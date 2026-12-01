import { Types } from 'mongoose';
import { AuditLog } from '../../models/AuditLog';
import { Bill } from '../../models/Bill';
import { GisSource } from '../../models/GisSource';
import { GisSyncRun } from '../../models/GisSyncRun';
import { Title } from '../../models/Title';
import { AppError } from '../../utils/http';
import { dueDateFor } from '../../utils/penalty';
import { decryptSecret } from '../../utils/secrets';
import { mappingProblem, mappingSchema } from '../importMapping';
import { stateContext } from '../stateContext';
import { lgaKey, prepareTitles } from '../titleImport.service';
import { fetchSource, GisConn, redact } from './connectors';
import { ExistingTitle, guardReason, NextTitle, planSync } from './plan';

const STALE_MS = 30 * 60_000;
const chunk = <T,>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
const defined = <T extends Record<string, unknown>>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

export interface SyncOptions { dryRun?: boolean; force?: boolean; trigger: 'MANUAL' | 'SCHEDULED'; userId?: string; allowPrivate?: boolean }

/** A run left RUNNING by a crashed or restarted server must not block the source forever. */
export async function reapStaleRuns() {
  await GisSyncRun.updateMany(
    { status: 'RUNNING', startedAt: { $lt: new Date(Date.now() - STALE_MS) } },
    { status: 'FAILED', error: 'Interrupted: the server restarted or the sync took too long.', finishedAt: new Date() },
  );
}

/**
 * Takes the source's lock and records a RUNNING run, then returns at once. `done` resolves when the work finishes
 * (the web request does not wait for it; the nightly job and tests do). Only one sync per source at a time.
 */
export async function startSync(sourceId: string, o: SyncOptions): Promise<{ runId: string; done: Promise<void> }> {
  await reapStaleRuns();
  const now = new Date();
  const source = await GisSource.findOneAndUpdate(
    { _id: sourceId, enabled: true, $or: [{ lockedAt: null }, { lockedAt: { $lt: new Date(now.getTime() - STALE_MS) } }] },
    { $set: { lockedAt: now } },
    { new: true },
  ).select('+secretEnc');
  if (!source) {
    const s = await GisSource.findById(sourceId).select('enabled').lean();
    if (!s) throw new AppError(404, 'GIS source not found');
    throw new AppError(409, s.enabled ? 'A sync is already running for this source.' : 'This source is switched off.');
  }
  const run = await GisSyncRun.create({ stateId: source.stateId, sourceId: source._id, trigger: o.trigger, dryRun: !!o.dryRun, force: !!o.force, triggeredBy: o.userId });
  return { runId: String(run._id), done: execute(source, String(run._id), o) };
}

async function execute(source: any, runId: string, o: SyncOptions): Promise<void> {
  let secret: string | undefined;
  let status: 'SUCCESS' | 'ABORTED' | 'FAILED' = 'SUCCESS';
  const set: Record<string, unknown> = {};
  try {
    secret = source.secretEnc ? decryptSecret(source.secretEnc) : undefined;
    const conn: GisConn = {
      type: source.type, url: source.url, options: source.options ?? {}, secret,
      auth: { type: source.auth?.type ?? 'NONE', headerName: source.auth?.headerName, username: source.auth?.username },
    };
    const table = await fetchSource(conn, { allowPrivate: o.allowPrivate });

    const mapping = mappingSchema.parse(source.mapping ?? {});
    const problem = mappingProblem(mapping, table.headers);
    if (problem) throw new Error(problem);
    const ctx = await stateContext(String(source.stateId));
    if (mapping.defaultLga && !ctx.lgaByKey.has(lgaKey(mapping.defaultLga))) throw new Error(`defaultLga "${mapping.defaultLga}" is not an LGA of this state`);

    const prepared = prepareTitles(table.rows, mapping, {
      lgaByKey: ctx.lgaByKey, allowedLandUses: (ctx.state.config as any)?.landUses ?? [], rentRates: ctx.rentRates, source: 'GIS',
    });

    const docs = await Title.find({ stateId: source.stateId })
      .select('fileNo fileNoKey gisId source ownerName phone lgaId landUse plotSizeSqm annualRentKobo rentSource status reviewFlags location').lean();
    const existing: ExistingTitle[] = docs.map((d: any) => ({
      id: String(d._id), fileNo: d.fileNo, fileNoKey: d.fileNoKey, gisId: d.gisId ?? undefined, source: d.source,
      ownerName: d.ownerName ?? '', phone: d.phone ?? undefined, lgaId: String(d.lgaId), landUse: d.landUse, plotSizeSqm: d.plotSizeSqm ?? undefined,
      annualRentKobo: d.annualRentKobo ?? 0, rentSource: d.rentSource ?? undefined, status: d.status, reviewFlags: d.reviewFlags ?? [],
      location: d.location?.coordinates?.length === 2 ? { lng: d.location.coordinates[0], lat: d.location.coordinates[1] } : undefined,
    }));

    const lgaNames = new Map(ctx.lgas.map((l: any) => [String(l._id), l.name as string]));
    const plan = planSync(prepared.valid, existing);
    const gisTitles = existing.filter((e) => e.source === 'GIS').length;
    const guard = guardReason({ fetched: table.rows.length, valid: prepared.valid.length, rejected: prepared.errors.length, gisTitles, missing: plan.missing.length, force: !!o.force });
    const toFlag = source.flagMissing && !guard.skipMissing ? plan.missing.filter((m) => !m.reviewFlags.includes('NOT_IN_GIS')) : [];

    const counts = {
      fetched: table.rows.length, valid: prepared.valid.length, rejected: prepared.errors.length + plan.conflicts.length,
      created: plan.creates.length, updated: plan.updates.length, unchanged: plan.unchanged.length,
      missing: plan.missing.length, flaggedMissing: toFlag.length, needsReview: prepared.needsReview, billsCreated: 0,
    };
    set.guard = guard.abort ?? guard.skipMissing ?? undefined;
    set.problems = [...prepared.errors, ...plan.conflicts].slice(0, 100);
    set.changes = plan.updates
      .filter((u) => u.fields.some((f) => f !== 'reviewFlags' && f !== 'location'))
      .slice(0, 100)
      .map((u) => ({ fileNo: u.next.fileNo, fields: u.fields.filter((f) => f !== 'reviewFlags'), before: pick(u.existing, u.fields, lgaNames), after: pick(u.next, u.fields, lgaNames) }));

    if (guard.abort) status = 'ABORTED';
    else if (!o.dryRun) Object.assign(counts, await apply({ source, plan, toFlag, ctx }));
    set.counts = counts;
  } catch (e: any) {
    status = 'FAILED';
    set.error = redact(e?.message ?? 'Sync failed', secret).slice(0, 500);
  } finally {
    set.status = status; set.finishedAt = new Date();
    await GisSyncRun.updateOne({ _id: runId }, { $set: set });
    await GisSource.updateOne({ _id: source._id }, { $unset: { lockedAt: 1 }, ...(o.dryRun ? {} : { $set: { lastRunAt: new Date(), lastStatus: status } }) });
    if (!o.dryRun) await AuditLog.create({ stateId: source.stateId, userId: o.userId, action: 'GIS_SYNC', entity: 'GisSource', entityId: String(source._id), meta: { runId, status, trigger: o.trigger, counts: set.counts, error: set.error } }).catch(() => undefined);
  }
}

/** The before/after values shown to people: LGA ids become names. */
const pick = (o: any, fields: string[], lgaNames: Map<string, string>) =>
  Object.fromEntries(fields.filter((f) => f !== 'reviewFlags').map((f) => [f, f === 'lgaId' ? lgaNames.get(String(o[f])) ?? null : f === 'location' ? (o[f] ? `${o[f].lat.toFixed(5)}, ${o[f].lng.toFixed(5)}` : null) : o[f] ?? null]));

async function apply(a: { source: any; plan: ReturnType<typeof planSync>; toFlag: ExistingTitle[]; ctx: Awaited<ReturnType<typeof stateContext>> }) {
  const { source, plan, toFlag } = a;
  const stateId = source.stateId as Types.ObjectId;
  const now = new Date();
  const location = (l?: { lat: number; lng: number }) => (l ? { location: { type: 'Point', coordinates: [l.lng, l.lat] } } : {});
  const fieldsOf = (t: NextTitle) => defined({
    fileNo: t.fileNo, fileNoKey: t.fileNoKey, gisId: t.gisId, ownerName: t.ownerName, phone: t.phone, lgaId: new Types.ObjectId(t.lgaId), landUse: t.landUse,
    plotSizeSqm: t.plotSizeSqm, annualRentKobo: t.annualRentKobo, rentSource: t.rentSource, status: t.status, reviewFlags: t.reviewFlags, ...location(t.location),
  });

  // new titles
  let created = 0;
  for (const part of chunk(plan.creates, 500)) {
    try {
      created += (await Title.insertMany(part.map((c) => ({
        stateId, source: 'GIS', lastSyncedAt: now,
        ...fieldsOf({ ...c, ownerName: c.ownerName ?? '', status: c.status, reviewFlags: c.reviewFlags, rentSource: c.rentSource }),
      })), { ordered: false })).length;
    } catch (e: any) {
      if (e?.code !== 11000 && !e?.writeErrors) throw e; // a concurrent import created some of these
      created += e.insertedDocs?.length ?? 0;
    }
  }
  // changed titles
  for (const part of chunk(plan.updates, 500)) {
    await Title.bulkWrite(part.map((u) => ({
      updateOne: { filter: { _id: new Types.ObjectId(u.id), stateId }, update: { $set: { ...fieldsOf(u.next), source: 'GIS', lastSyncedAt: now }, $unset: { gisMissingSince: 1 } } },
    })), { ordered: false });
  }
  // present and identical: just record that we saw them
  for (const ids of chunk(plan.unchanged, 1000)) {
    await Title.updateMany({ _id: { $in: ids }, stateId }, { $set: { source: 'GIS', lastSyncedAt: now }, $unset: { gisMissingSince: 1 } });
  }
  // gone from the GIS: flag for a human, never delete and never stop billing
  let flagged = 0;
  for (const part of chunk(toFlag, 1000)) {
    const r = await Title.updateMany({ _id: { $in: part.map((m) => new Types.ObjectId(m.id)) }, stateId }, { $addToSet: { reviewFlags: 'NOT_IN_GIS' }, $set: { gisMissingSince: now } });
    flagged += r.modifiedCount;
  }

  // Titles that just became billable get this year's bill, but only once the year's billing run has happened.
  const year = now.getUTCFullYear();
  let billsCreated = 0;
  if (await Bill.exists({ stateId, year })) {
    const dueDate = dueDateFor(year, (a.ctx.state.config as any) ?? { dueMonth: 3, dueDay: 31 });
    const candidates: { titleId: Types.ObjectId; lgaId: string; base: number }[] = plan.updates
      .filter((u) => u.next.status === 'ACTIVE' && u.existing.status !== 'ACTIVE' && u.next.annualRentKobo > 0)
      .map((u) => ({ titleId: new Types.ObjectId(u.id), lgaId: u.next.lgaId, base: u.next.annualRentKobo }));
    const newActive = plan.creates.filter((c) => c.status === 'ACTIVE' && c.annualRentKobo > 0);
    for (const part of chunk(newActive, 1000)) {
      const found = await Title.find({ stateId, fileNoKey: { $in: part.map((c) => c.fileNoKey) } }).select('_id fileNoKey').lean();
      const byKey = new Map(found.map((f: any) => [f.fileNoKey, f._id as Types.ObjectId]));
      for (const c of part) { const id = byKey.get(c.fileNoKey); if (id) candidates.push({ titleId: id, lgaId: c.lgaId, base: c.annualRentKobo }); }
    }
    for (const part of chunk(candidates, 500)) {
      const r = await Bill.bulkWrite(part.map((c) => ({
        updateOne: { filter: { titleId: c.titleId, year }, update: { $setOnInsert: { stateId, lgaId: new Types.ObjectId(c.lgaId), baseAmountKobo: c.base, dueDate, status: 'UNPAID' } }, upsert: true },
      })), { ordered: false });
      billsCreated += r.upsertedCount;
    }
  }
  return { created, flaggedMissing: flagged, billsCreated };
}
