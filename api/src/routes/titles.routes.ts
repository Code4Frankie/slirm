import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth';
import { authTenant, publicTenant } from '../middleware/tenant';
import { AuditLog } from '../models/AuditLog';
import { ImportMapping } from '../models/ImportMapping';
import { Lga } from '../models/Lga';
import { State } from '../models/State';
import { Bill } from '../models/Bill';
import { Title } from '../models/Title';
import { ImportMappingConfig, mappingProblem, mappingSchema, suggestMapping } from '../services/importMapping';
import { readSource, SourceTable } from '../services/importReader';
import { stateContext } from '../services/stateContext';
import { lgaKey, normalizePhone, persistTitles, prepareSingleTitle, prepareTitles } from '../services/titleImport.service';
import { dueDateFor } from '../utils/penalty';
import { fileNoKey } from '../utils/fileNo';
import { maskName } from '../utils/mask';
import { AppError, asyncHandler } from '../utils/http';

const router = Router();
const staff = [requireAuth, requireRole('SUPER_ADMIN', 'STATE_ADMIN', 'OFFICER')] as const;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 30 * 1024 * 1024, files: 1 } });

// ---------- public: citizen lookup (minimal, masked data only; NDPA) ----------
router.get(
  '/search',
  publicTenant,
  asyncHandler(async (req, res) => {
    const { file_no } = z.object({ file_no: z.string().min(3).max(60) }).parse(req.query);
    const title = await Title.findOne({ stateId: req.stateId, fileNoKey: fileNoKey(file_no), status: 'ACTIVE' })
      .populate('lgaId', 'name')
      .lean();
    if (!title) throw new AppError(404, 'No title found for that file number');
    res.json({ fileNo: title.fileNo, ownerName: maskName(title.ownerName ?? ''), lga: (title.lgaId as any)?.name, landUse: title.landUse });
  }),
);

// ---------- staff: import ----------
const distinct = (t: SourceTable, column: string | undefined, n = 30) => {
  if (!column) return [];
  const m = new Map<string, number>();
  for (const r of t.rows) { const v = (r.data[column] ?? '').trim() || '(blank)'; m.set(v, (m.get(v) ?? 0) + 1); }
  return [...m].map(([value, rows]) => ({ value, rows })).sort((a, b) => b.rows - a.rows).slice(0, n);
};

// Step 1: look at the file. Returns its columns, a suggested mapping, sample rows and the distinct LGA /
// land-use values, so the UI can show "your file says X, we will treat it as Y" before anything is imported.
router.post(
  '/import/inspect',
  ...staff,
  authTenant,
  upload.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file) throw new AppError(400, 'Attach a file in the "file" field');
    const table = await readSource(req.file.buffer, req.file.originalname);
    const suggested = suggestMapping(table.headers);
    const ctx = await stateContext(req.stateId!);
    const saved = await ImportMapping.find({ stateId: req.stateId }).select('name').lean();
    res.json({
      format: table.format,
      rowCount: table.rows.length,
      headers: table.headers,
      hasGeometry: table.hasGeometry,
      geometryProblems: table.geometryProblems,
      sample: table.rows.slice(0, 5).map((r) => ({ row: r.rowNumber, ...r.data })),
      suggestedMapping: { fields: suggested },
      distinct: { lga: distinct(table, suggested.lga), landUse: distinct(table, suggested.land_use) },
      stateLgas: ctx.lgas.map((l) => l.name).sort(),
      stateLandUses: (ctx.state.config as any)?.landUses ?? [],
      rentRatesConfigured: ctx.rentRates.length,
      savedMappings: saved.map((s) => s.name),
    });
  }),
);

// Step 2/3: validate (dry_run=true) then commit. Fields: file, mapping (JSON, optional), save_mapping_as (optional).
//   ?mapping_name=<saved>   use a saved mapping instead of sending one
//   ?on_duplicate=skip|update
router.post(
  '/bulk-upload',
  ...staff,
  authTenant,
  upload.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file) throw new AppError(400, 'Attach a file in the "file" field');
    const q = z.object({
      dry_run: z.enum(['true', 'false']).default('false'),
      on_duplicate: z.enum(['skip', 'update']).default('skip'),
      mapping_name: z.string().optional(),
    }).parse(req.query);
    const dryRun = q.dry_run === 'true';

    const table = await readSource(req.file.buffer, req.file.originalname);

    // which mapping? explicit JSON > saved name > best guess from the headers
    let mapping: ImportMappingConfig;
    if (typeof req.body?.mapping === 'string' && req.body.mapping.trim()) {
      let raw: unknown;
      try { raw = JSON.parse(req.body.mapping); } catch { throw new AppError(400, 'mapping must be valid JSON'); }
      mapping = mappingSchema.parse(raw);
    } else if (q.mapping_name) {
      const saved = await ImportMapping.findOne({ stateId: req.stateId, name: q.mapping_name }).lean();
      if (!saved) throw new AppError(404, `No saved mapping called "${q.mapping_name}"`);
      mapping = mappingSchema.parse(saved.config);
    } else {
      mapping = mappingSchema.parse({ fields: suggestMapping(table.headers) });
    }

    const problem = mappingProblem(mapping, table.headers);
    if (problem) throw new AppError(400, problem);

    const ctx = await stateContext(req.stateId!);
    if (mapping.defaultLga && !ctx.lgaByKey.has(lgaKey(mapping.defaultLga))) throw new AppError(400, `defaultLga "${mapping.defaultLga}" is not an LGA of this state`);

    const source = table.hasGeometry ? 'GIS' : 'UPLOAD';
    const prepared = prepareTitles(table.rows, mapping, {
      lgaByKey: ctx.lgaByKey,
      allowedLandUses: (ctx.state.config as any)?.landUses ?? [],
      restrictLgaId: req.user?.role === 'OFFICER' ? req.user.lgaId : undefined,
      rentRates: ctx.rentRates,
      source,
    });
    const counts = await persistTitles({ stateId: req.stateId!, valid: prepared.valid, onDuplicate: q.on_duplicate, dryRun, source });

    if (!dryRun) {
      const name = typeof req.body?.save_mapping_as === 'string' ? req.body.save_mapping_as.trim() : '';
      if (name) {
        await ImportMapping.findOneAndUpdate(
          { stateId: req.stateId, name },
          { config: mapping, createdBy: req.user!.id },
          { upsert: true },
        );
      }
      await AuditLog.create({
        stateId: req.stateId, userId: req.user!.id, action: 'TITLES_IMPORT',
        meta: { fileName: req.file.originalname, format: table.format, totalRows: table.rows.length, rejected: prepared.errors.length, ...counts, needsReview: prepared.needsReview, onDuplicate: q.on_duplicate },
      });
    }

    res.status(prepared.errors.length && !prepared.valid.length ? 422 : 200).json({
      dryRun,
      format: table.format,
      totalRows: table.rows.length,
      validRows: prepared.valid.length,
      rejectedRows: prepared.errors.length,
      ...counts,
      needsReview: prepared.needsReview, // imported, but not billed until rent is set
      rentSources: prepared.rentSources,
      flags: prepared.flagCounts,
      expectedAnnualRevenueKobo: prepared.expectedAnnualRevenueKobo,
      unmapped: prepared.unmapped, // LGA / land-use values we could not place: add aliases and re-run
      mappingUsed: mapping,
      preview: prepared.valid.slice(0, 10).map((v) => ({
        row: v.rowNumber, fileNo: v.fileNo, owner: v.ownerName, landUse: v.landUse, plotSizeSqm: v.plotSizeSqm,
        annualRentKobo: v.annualRentKobo, rentSource: v.rentSource, status: v.status, flags: v.reviewFlags,
      })),
      errors: prepared.errors.slice(0, 200),
      errorsTruncated: prepared.errors.length > 200,
    });
  }),
);

router.get('/import-mappings', ...staff, authTenant, asyncHandler(async (req, res) => {
  res.json(await ImportMapping.find({ stateId: req.stateId }).select('name config updatedAt -_id').sort({ name: 1 }).lean());
}));

router.delete('/import-mappings/:name', requireAuth, requireRole('SUPER_ADMIN', 'STATE_ADMIN'), authTenant, asyncHandler(async (req, res) => {
  const r = await ImportMapping.deleteOne({ stateId: req.stateId, name: req.params.name });
  if (!r.deletedCount) throw new AppError(404, 'No such mapping');
  res.sendStatus(204);
}));

router.get('/bulk-upload/template', ...staff, (_req, res) => {
  res.type('text/csv').attachment('slirms-titles-template.csv').send(
    'file_no,owner_name,phone,lga,land_use,plot_size,annual_rent\n' +
      'BN1001,Terkimbi Iorfa,08031234567,Makurdi,RESIDENTIAL,600,25000\n' +
      'BN1002,Grace Adamu,08051234567,Makurdi,COMMERCIAL,450,60000\n',
  );
});

// ---------- staff: browse and fix titles ----------
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

router.get(
  '/',
  ...staff,
  authTenant,
  asyncHandler(async (req, res) => {
    const q = z.object({
      q: z.string().trim().max(80).optional(),
      status: z.enum(['ACTIVE', 'INACTIVE', 'REVOKED', 'NEEDS_REVIEW']).optional(),
      lga_id: z.string().length(24).optional(),
      page: z.coerce.number().int().min(1).default(1),
      limit: z.coerce.number().int().min(1).max(100).default(25),
    }).parse(req.query);
    const filter: Record<string, unknown> = { stateId: req.stateId };
    if (q.status) filter.status = q.status;
    const lga = req.user?.role === 'OFFICER' ? req.user.lgaId : q.lga_id;
    if (lga) filter.lgaId = lga;
    if (q.q) {
      const key = fileNoKey(q.q);
      filter.$or = [
        ...(key.length >= 2 ? [{ fileNoKey: { $regex: '^' + escapeRe(key) } }] : []),
        { ownerName: { $regex: escapeRe(q.q), $options: 'i' } },
      ];
    }
    const [items, total] = await Promise.all([
      Title.find(filter).populate('lgaId', 'name').sort({ fileNoKey: 1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean(),
      Title.countDocuments(filter),
    ]);
    res.json({
      page: q.page, limit: q.limit, total,
      items: items.map((t: any) => ({
        id: t._id, fileNo: t.fileNo, ownerName: t.ownerName, phone: t.phone ?? null, lga: t.lgaId?.name, landUse: t.landUse,
        plotSizeSqm: t.plotSizeSqm ?? null, annualRentKobo: t.annualRentKobo, rentSource: t.rentSource ?? null,
        status: t.status, reviewFlags: t.reviewFlags ?? [], source: t.source,
      })),
    });
  }),
);

// Fix a title (typically one held back as NEEDS_REVIEW): set the rent, owner, phone, land use or status.
// Add one title by hand (for a title that is not in the GIS or a file). Same rules as an import, see prepareSingleTitle.
// A billable title gets this year's bill straight away, so the owner can find it and pay online at once.
const createSchema = z.object({
  fileNo: z.string().trim().min(1, 'Enter the file number').max(60),
  ownerName: z.string().trim().max(120).default(''),
  phone: z.string().trim().max(20).default(''),
  lgaId: z.string().regex(/^[a-f0-9]{24}$/, 'Choose an LGA'),
  landUse: z.string().trim().min(1, 'Choose a land use'),
  plotSizeSqm: z.number().positive().max(1_000_000_000).optional(),
  annualRentNaira: z.number().positive().max(1_000_000_000_000).optional(),
});

router.post(
  '/',
  ...staff,
  authTenant,
  asyncHandler(async (req, res) => {
    const body = createSchema.parse(req.body);
    if (req.user?.role === 'OFFICER' && body.lgaId !== req.user.lgaId) throw new AppError(403, 'Not your LGA');
    const ctx = await stateContext(req.stateId!);
    const prepared = prepareSingleTitle(body, {
      lgaByKey: ctx.lgaByKey,
      allowedLandUses: (ctx.state.config as any)?.landUses ?? [],
      rentRates: ctx.rentRates,
      source: 'MANUAL',
    });
    if ('error' in prepared) throw new AppError(400, prepared.error);
    const t = prepared.title;

    const counts = await persistTitles({ stateId: req.stateId!, valid: [t], onDuplicate: 'skip', dryRun: false, source: 'MANUAL' });
    if (counts.inserted !== 1) throw new AppError(409, `A title with file number ${t.fileNo} already exists in this state.`);
    const saved = await Title.findOne({ stateId: req.stateId, fileNoKey: t.fileNoKey }).populate('lgaId', 'name').lean();
    if (!saved) throw new AppError(500, 'The title was saved but could not be read back');

    let billCreated = false;
    if (saved.status === 'ACTIVE') {
      const year = new Date().getUTCFullYear();
      const r = await Bill.updateOne(
        { titleId: saved._id, year },
        { $setOnInsert: { stateId: saved.stateId, lgaId: (saved.lgaId as any)._id, baseAmountKobo: saved.annualRentKobo, dueDate: dueDateFor(year, (ctx.state.config as any) ?? { dueMonth: 3, dueDay: 31 }), status: 'UNPAID' } },
        { upsert: true },
      );
      billCreated = r.upsertedCount > 0;
    }
    await AuditLog.create({
      stateId: req.stateId, userId: req.user!.id, action: 'TITLE_CREATED', entity: 'Title', entityId: String(saved._id),
      meta: { fileNo: saved.fileNo, status: saved.status, rentSource: saved.rentSource, billCreated },
    });
    res.status(201).json({
      id: saved._id, fileNo: saved.fileNo, ownerName: saved.ownerName, phone: saved.phone ?? null, lga: (saved.lgaId as any)?.name, landUse: saved.landUse,
      plotSizeSqm: saved.plotSizeSqm ?? null, annualRentKobo: saved.annualRentKobo, rentSource: saved.rentSource ?? null, status: saved.status,
      reviewFlags: saved.reviewFlags, billCreated,
    });
  }),
);

const patchSchema = z.object({
  annualRentNaira: z.number().positive().max(1_000_000_000).optional(),
  ownerName: z.string().trim().min(2).max(120).optional(),
  phone: z.string().trim().optional(),
  landUse: z.string().trim().optional(),
  status: z.enum(['ACTIVE', 'INACTIVE', 'REVOKED']).optional(),
}).refine((b) => Object.keys(b).length > 0, 'Nothing to update');

router.patch(
  '/:id',
  ...staff,
  authTenant,
  asyncHandler(async (req, res) => {
    if (!/^[a-f0-9]{24}$/.test(req.params.id)) throw new AppError(404, 'Title not found');
    const body = patchSchema.parse(req.body);
    const title = await Title.findOne({ _id: req.params.id, stateId: req.stateId });
    if (!title) throw new AppError(404, 'Title not found');
    if (req.user?.role === 'OFFICER' && String(title.lgaId) !== req.user.lgaId) throw new AppError(403, 'Not your LGA');
    const state = await State.findById(req.stateId).lean();

    const before = { rent: title.annualRentKobo, status: title.status };
    if (body.ownerName) { title.ownerName = body.ownerName; title.reviewFlags = title.reviewFlags.filter((f) => f !== 'MISSING_OWNER'); }
    if (body.phone !== undefined) {
      const p = body.phone ? normalizePhone(body.phone) : null;
      if (body.phone && !p) throw new AppError(400, 'Phone must be a valid Nigerian number');
      title.phone = p ?? undefined;
      title.reviewFlags = title.reviewFlags.filter((f) => f !== 'BAD_PHONE');
    }
    if (body.landUse) {
      const use = body.landUse.toUpperCase();
      if (!((state?.config as any)?.landUses ?? []).map((u: string) => u.toUpperCase()).includes(use)) throw new AppError(400, `Unknown land use ${use}`);
      title.landUse = use;
    }
    if (body.annualRentNaira) {
      title.annualRentKobo = Math.round(body.annualRentNaira * 100);
      title.rentSource = 'MANUAL';
      title.reviewFlags = title.reviewFlags.filter((f) => !['NO_RENT', 'NO_RATE', 'NO_AREA', 'BAD_RENT'].includes(f));
    }
    if (body.status) title.status = body.status;
    else if (title.status === 'NEEDS_REVIEW' && title.annualRentKobo > 0) title.status = 'ACTIVE';
    if (title.status === 'ACTIVE' && !title.annualRentKobo) throw new AppError(400, 'Set an annual rent before activating this title');
    await title.save();

    // a title that just became billable gets this year's bill straight away (the Jan 1 job already ran)
    if (title.status === 'ACTIVE' && before.status !== 'ACTIVE') {
      const year = new Date().getUTCFullYear();
      await Bill.updateOne(
        { titleId: title._id, year },
        { $setOnInsert: { stateId: title.stateId, lgaId: title.lgaId, baseAmountKobo: title.annualRentKobo, dueDate: dueDateFor(year, (state?.config as any) ?? { dueMonth: 3, dueDay: 31 }), status: 'UNPAID' } },
        { upsert: true },
      );
    }
    await AuditLog.create({
      stateId: req.stateId, userId: req.user!.id, action: 'TITLE_UPDATED', entity: 'Title', entityId: String(title._id),
      meta: { fields: Object.keys(body), before, after: { rent: title.annualRentKobo, status: title.status } },
    });
    res.json({ id: title._id, status: title.status, annualRentKobo: title.annualRentKobo, reviewFlags: title.reviewFlags });
  }),
);

export default router;
