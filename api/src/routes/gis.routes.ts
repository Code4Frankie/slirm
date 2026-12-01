import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth';
import { authTenant } from '../middleware/tenant';
import { AuditLog } from '../models/AuditLog';
import { GisSource } from '../models/GisSource';
import { GisSyncRun } from '../models/GisSyncRun';
import { AUTH_TYPES, fetchSource, GIS_TYPES, GisConn } from '../services/gis/connectors';
import { reapStaleRuns, startSync } from '../services/gis/sync';
import { mappingSchema, suggestMapping } from '../services/importMapping';
import { stateContext } from '../services/stateContext';
import { AppError, asyncHandler } from '../utils/http';
import { assertAllowedUrl } from '../utils/safeFetch';
import { decryptSecret, encryptSecret, secretsConfigured } from '../utils/secrets';

const router = Router();
router.use(requireAuth, requireRole('SUPER_ADMIN', 'STATE_ADMIN'), authTenant);
const superOnly = requireRole('SUPER_ADMIN'); // connection details and credentials are platform-operator business
const validId = (id: string) => /^[a-f0-9]{24}$/.test(id);

const options = z.object({
  where: z.string().max(300).optional(), outFields: z.string().max(300).optional(), orderBy: z.string().max(80).optional(),
  pageSize: z.number().int().min(10).max(5000).optional(), typeName: z.string().max(200).optional(),
  wfsVersion: z.enum(['1.1.0', '2.0.0']).optional(), format: z.enum(['geojson', 'csv']).optional(),
}).default({});
const auth = z.object({
  type: z.enum(AUTH_TYPES).default('NONE'),
  headerName: z.string().max(60).regex(/^[A-Za-z0-9-]+$/, 'Header names use letters, digits and dashes').optional(),
  username: z.string().max(100).optional(),
  secret: z.string().max(2000).optional(),
  clearSecret: z.boolean().optional(),
}).default({ type: 'NONE' });
const sourceSchema = z.object({
  name: z.string().trim().min(2).max(80),
  type: z.enum(GIS_TYPES),
  url: z.string().trim().max(500),
  options, auth,
  mapping: mappingSchema.optional(),
  enabled: z.boolean().default(true),
  schedule: z.enum(['MANUAL', 'NIGHTLY']).default('MANUAL'),
  flagMissing: z.boolean().default(true),
});

function checkUrl(url: string) {
  try { assertAllowedUrl(url, process.env.GIS_ALLOW_PRIVATE === 'true'); } catch (e: any) { throw new AppError(400, e.message); }
  // the URL is stored as plain text, so credentials must go in the encrypted field instead
  if (/[?&](token|api_?key|access_?key|key|password|secret|auth)=/i.test(url)) throw new AppError(400, 'Do not put a token or key in the URL. Use the credentials field so it is stored encrypted.');
}
const publicShape = (s: any) => ({
  id: s._id, name: s.name, type: s.type, url: s.url, options: s.options ?? {}, mapping: s.mapping ?? null,
  auth: { type: s.auth?.type ?? 'NONE', headerName: s.auth?.headerName ?? null, username: s.auth?.username ?? null, hasSecret: !!s.secretEnc },
  enabled: s.enabled, schedule: s.schedule, flagMissing: s.flagMissing, running: !!s.lockedAt && Date.now() - new Date(s.lockedAt).getTime() < 30 * 60_000,
  lastRunAt: s.lastRunAt ?? null, lastStatus: s.lastStatus ?? null,
});

router.get('/sources', asyncHandler(async (req, res) => {
  const list = await GisSource.find({ stateId: req.stateId }).select('+secretEnc').sort({ name: 1 }).lean();
  res.json(list.map(publicShape));
}));

router.post('/sources', superOnly, asyncHandler(async (req, res) => {
  const b = sourceSchema.parse(req.body);
  checkUrl(b.url);
  if (b.auth.secret && !secretsConfigured()) throw new AppError(400, 'SECRETS_KEY is not set on the server, so credentials cannot be stored safely.');
  if (await GisSource.exists({ stateId: req.stateId, name: b.name })) throw new AppError(409, 'There is already a source with that name.');
  const s = await GisSource.create({
    stateId: req.stateId, name: b.name, type: b.type, url: b.url, options: b.options, mapping: b.mapping, enabled: b.enabled, schedule: b.schedule, flagMissing: b.flagMissing,
    auth: { type: b.auth.type, headerName: b.auth.headerName, username: b.auth.username },
    ...(b.auth.secret ? { secretEnc: encryptSecret(b.auth.secret) } : {}), createdBy: req.user!.id,
  });
  await AuditLog.create({ stateId: req.stateId, userId: req.user!.id, action: 'GIS_SOURCE_CREATED', entity: 'GisSource', entityId: String(s._id), meta: { name: b.name, type: b.type } });
  res.status(201).json({ id: s._id });
}));

router.put('/sources/:id', superOnly, asyncHandler(async (req, res) => {
  if (!validId(req.params.id)) throw new AppError(404, 'GIS source not found');
  const b = sourceSchema.parse(req.body);
  checkUrl(b.url);
  if (b.auth.secret && !secretsConfigured()) throw new AppError(400, 'SECRETS_KEY is not set on the server, so credentials cannot be stored safely.');
  const set: Record<string, unknown> = {
    name: b.name, type: b.type, url: b.url, options: b.options, mapping: b.mapping, enabled: b.enabled, schedule: b.schedule, flagMissing: b.flagMissing,
    'auth.type': b.auth.type, 'auth.headerName': b.auth.headerName, 'auth.username': b.auth.username,
  };
  if (b.auth.secret) set.secretEnc = encryptSecret(b.auth.secret);
  const r = await GisSource.updateOne({ _id: req.params.id, stateId: req.stateId }, { $set: set, ...(b.auth.clearSecret || b.auth.type === 'NONE' ? { $unset: { secretEnc: 1 } } : {}) });
  if (!r.matchedCount) throw new AppError(404, 'GIS source not found');
  await AuditLog.create({ stateId: req.stateId, userId: req.user!.id, action: 'GIS_SOURCE_UPDATED', entity: 'GisSource', entityId: req.params.id, meta: { credentialsChanged: !!b.auth.secret || !!b.auth.clearSecret } });
  res.json({ saved: true });
}));

router.delete('/sources/:id', superOnly, asyncHandler(async (req, res) => {
  if (!validId(req.params.id)) throw new AppError(404, 'GIS source not found');
  const s = await GisSource.findOne({ _id: req.params.id, stateId: req.stateId }).lean();
  if (!s) throw new AppError(404, 'GIS source not found');
  if (s.lockedAt && Date.now() - new Date(s.lockedAt).getTime() < 30 * 60_000) throw new AppError(409, 'A sync is running; wait for it to finish.');
  await GisSource.deleteOne({ _id: s._id });
  await AuditLog.create({ stateId: req.stateId, userId: req.user!.id, action: 'GIS_SOURCE_DELETED', entity: 'GisSource', entityId: req.params.id, meta: { name: s.name } });
  res.sendStatus(204);
}));

// Try a connection WITHOUT saving: fetches one small page and suggests a mapping. Send `sourceId` to reuse a stored credential.
router.post('/sources/test', superOnly, asyncHandler(async (req, res) => {
  const b = sourceSchema.partial({ name: true, mapping: true, enabled: true, schedule: true, flagMissing: true }).extend({ sourceId: z.string().optional() }).parse(req.body);
  checkUrl(b.url);
  let secret = b.auth.secret;
  if (!secret && b.sourceId && validId(b.sourceId)) {
    const stored = await GisSource.findOne({ _id: b.sourceId, stateId: req.stateId }).select('+secretEnc').lean();
    if (stored?.secretEnc) secret = decryptSecret(stored.secretEnc);
  }
  const conn: GisConn = { type: b.type, url: b.url, options: b.options, auth: { type: b.auth.type, headerName: b.auth.headerName, username: b.auth.username }, secret };
  let table;
  try { table = await fetchSource(conn, { maxRows: 25, pageSize: 25, maxPages: 1 }); } catch (e: any) { throw new AppError(400, e.message); }
  const suggested = suggestMapping(table.headers);
  const ctx = await stateContext(req.stateId!);
  const distinct = (col?: string) => {
    if (!col) return [];
    const m = new Map<string, number>();
    for (const r of table.rows) { const v = (r.data[col] ?? '').trim() || '(blank)'; m.set(v, (m.get(v) ?? 0) + 1); }
    return [...m].map(([value, rows]) => ({ value, rows })).sort((a, c) => c.rows - a.rows);
  };
  res.json({
    format: table.format, rowCount: table.rows.length, headers: table.headers, hasGeometry: table.hasGeometry,
    sample: table.rows.slice(0, 5).map((r) => ({ row: r.rowNumber, ...r.data })),
    suggestedMapping: { fields: suggested }, distinct: { lga: distinct(suggested.lga), landUse: distinct(suggested.land_use) },
    stateLgas: ctx.lgas.map((l) => l.name).sort(), stateLandUses: (ctx.state.config as any)?.landUses ?? [], rentRatesConfigured: ctx.rentRates.length,
  });
}));

// Start a sync. Returns immediately (202); the work continues in the background. ?dry_run=true reports without writing.
router.post('/sources/:id/sync', asyncHandler(async (req, res) => {
  if (!validId(req.params.id)) throw new AppError(404, 'GIS source not found');
  const q = z.object({ dry_run: z.enum(['true', 'false']).default('false'), force: z.enum(['true', 'false']).default('false') }).parse(req.query);
  if (q.force === 'true' && req.user!.role !== 'SUPER_ADMIN') throw new AppError(403, 'Only the platform administrator can override the safety checks.');
  if (!(await GisSource.exists({ _id: req.params.id, stateId: req.stateId }))) throw new AppError(404, 'GIS source not found');
  const { runId, done } = await startSync(req.params.id, { dryRun: q.dry_run === 'true', force: q.force === 'true', trigger: 'MANUAL', userId: req.user!.id });
  done.catch((e) => console.error('GIS sync crashed:', e?.message));
  res.status(202).json({ runId });
}));

router.get('/runs', asyncHandler(async (req, res) => {
  await reapStaleRuns();
  const q = z.object({ source_id: z.string().optional(), limit: z.coerce.number().int().min(1).max(50).default(15) }).parse(req.query);
  const filter: Record<string, unknown> = { stateId: req.stateId, ...(q.source_id && validId(q.source_id) ? { sourceId: q.source_id } : {}) };
  const runs = await GisSyncRun.find(filter).select('-changes -problems').sort({ startedAt: -1 }).limit(q.limit).lean();
  res.json(runs.map((r) => ({ id: r._id, sourceId: r.sourceId, trigger: r.trigger, dryRun: r.dryRun, status: r.status, startedAt: r.startedAt, finishedAt: r.finishedAt ?? null, counts: r.counts, guard: r.guard ?? null, error: r.error ?? null })));
}));

router.get('/runs/:id', asyncHandler(async (req, res) => {
  if (!validId(req.params.id)) throw new AppError(404, 'Run not found');
  const r = await GisSyncRun.findOne({ _id: req.params.id, stateId: req.stateId }).lean();
  if (!r) throw new AppError(404, 'Run not found');
  res.json({ id: r._id, sourceId: r.sourceId, trigger: r.trigger, dryRun: r.dryRun, force: r.force, status: r.status, startedAt: r.startedAt, finishedAt: r.finishedAt ?? null, counts: r.counts, guard: r.guard ?? null, error: r.error ?? null, changes: r.changes, errors: r.problems });
}));

export default router;
