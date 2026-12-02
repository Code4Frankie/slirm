// The one place the API's public contract is described. `npm run docs:build` turns this into
//   docs/openapi.json                         (served as Swagger UI at /docs)
//   postman/slirms.postman_collection.json    (import into Postman)
// scripts/docs.test.mjs fails if a route in src/routes/ is missing from here, or if the generated files are stale.
//
// auth: 'public' | 'any' (any signed-in user) | 'staff' (SUPER_ADMIN, STATE_ADMIN, OFFICER) | 'admin' (SUPER_ADMIN, STATE_ADMIN) | 'super' (SUPER_ADMIN)
// tenant: 'state' = public lookups need ?state=BN; staff calls need ?state_id= only when signed in as SUPER_ADMIN.

const page = [['page', 'integer', 'Page number, from 1', { default: 1 }], ['limit', 'integer', 'Rows per page, 1 to 100', { default: 25 }]];
const year = ['year', 'integer', 'Billing year (defaults to the current year)'];
const lgaId = ['lga_id', 'string', 'Only this LGA (officers are always limited to their own)'];

export const tags = [
  ['Auth', 'Staff sign-in and password changes.'],
  ['Reference', 'States and LGAs. Public.'],
  ['Citizen', 'What a land owner does: find a title, see bills, pay, verify a receipt. Public; pass ?state=<code>.'],
  ['Titles', 'The land registry: search, edit, import files.'],
  ['Billing', 'Creating a year’s bills.'],
  ['Payments', 'Payment history and provider webhooks.'],
  ['Dashboard', 'Revenue figures and defaulters.'],
  ['Settings', 'State configuration, rent rates and payment account.'],
  ['Users', 'Staff accounts.'],
  ['GIS', 'Keep titles in step with a state’s GIS.'],
  ['System', 'Health.'],
];

const mappingBody = { type: 'object', description: 'How a file’s or GIS’s columns map onto SLIRMS fields (see the upload screen). `fields` maps our field name to their column name.', properties: {
  fields: { type: 'object', additionalProperties: { type: 'string' }, example: { file_no: 'PLOT_NO', lga: 'LGA_NAME', land_use: 'LANDUSE' } },
  defaultLga: { type: 'string' }, defaultLandUse: { type: 'string' }, lgaAliases: { type: 'object', additionalProperties: { type: 'string' } }, landUseAliases: { type: 'object', additionalProperties: { type: 'string' } },
  rentMode: { type: 'string', enum: ['FILE_ELSE_CALCULATED', 'FILE_ONLY', 'CALCULATED_ONLY'] }, rentUnit: { type: 'string', enum: ['NAIRA', 'KOBO'] }, plotSizeUnit: { type: 'string', enum: ['SQM', 'HECTARES', 'SQFT'] } } };

export const endpoints = [
  // ---- System
  { tag: 'System', method: 'get', path: '/health', root: true, auth: 'public', summary: 'Health check', description: 'Returns `{ ok: true }` when the API is running. Not under /api/v1.', example: { ok: true } },

  // ---- Auth
  { tag: 'Auth', method: 'post', path: '/auth/login', auth: 'public', summary: 'Sign in',
    description: 'Returns a token to send as `Authorization: Bearer <token>`. Repeated failures lock the account for a while (429).',
    body: { required: ['email', 'password'], properties: { email: { type: 'string', format: 'email' }, password: { type: 'string' } }, example: { email: 'admin.bn@slirms.test', password: 'ChangeMe123!' } },
    example: { token: '<jwt>', user: { id: '66f0…', name: 'Benue Admin', email: 'admin.bn@slirms.test', role: 'STATE_ADMIN', stateId: '66e0…', mustChangePassword: false } },
    test: "pm.collectionVariables.set('token', pm.response.json().token);" },
  { tag: 'Auth', method: 'get', path: '/auth/me', auth: 'any', summary: 'Who am I', description: 'The signed-in user and their state. Works even while a password change is required.', example: { user: { id: '66f0…', name: 'Benue Admin', email: 'admin.bn@slirms.test', role: 'STATE_ADMIN', lgaId: null, mustChangePassword: false }, state: { id: '66e0…', code: 'BN', name: 'Benue' } } },
  { tag: 'Auth', method: 'post', path: '/auth/change-password', auth: 'any', summary: 'Change password',
    description: 'At least 10 characters with letters and numbers. Returns a fresh token; every older token stops working.',
    body: { required: ['currentPassword', 'newPassword'], properties: { currentPassword: { type: 'string' }, newPassword: { type: 'string', minLength: 10 } }, example: { currentPassword: 'ChangeMe123!', newPassword: 'River-stone-482' } },
    example: { token: '<jwt>' }, test: "pm.collectionVariables.set('token', pm.response.json().token);" },

  // ---- Reference
  { tag: 'Reference', method: 'get', path: '/reference/states', auth: 'public', summary: 'List states', description: 'All states; `isActive` says whether citizens can use it yet.', example: [{ id: '66e0…', code: 'BN', name: 'Benue', zone: 'North Central', isActive: true }] },
  { tag: 'Reference', method: 'get', path: '/reference/states/{code}/lgas', auth: 'public', summary: 'List a state’s LGAs', pathParams: [['code', 'State code, e.g. BN', 'BN']], example: [{ id: '66e1…', name: 'Makurdi' }] },

  // ---- Citizen
  { tag: 'Citizen', method: 'get', path: '/titles/search', auth: 'public', tenant: 'state', summary: 'Find a title by file number', description: 'Spaces and dashes in the file number do not matter. Owner name is masked.',
    query: [['file_no', 'string', 'File number as written on the title document', { required: true, example: 'BN/MK/0012/2004' }]], example: { fileNo: 'BN/MK/0012/2004', ownerName: 'A*** O***', lga: 'Makurdi', landUse: 'RESIDENTIAL' } },
  { tag: 'Citizen', method: 'get', path: '/bills/{fileNo}', auth: 'public', tenant: 'state', summary: 'Bills for a title', description: 'Includes today’s late penalty and the convenience fee. Amounts are in kobo.',
    pathParams: [['fileNo', 'File number', 'BN/MK/0012/2004']], example: { fileNo: 'BN/MK/0012/2004', bills: [{ id: '66f1…', year: 2026, dueDate: '2026-03-31T22:59:59.000Z', baseKobo: 4510000, penaltyKobo: 902000, totalKobo: 5412000, feeKobo: 50000, payableKobo: 5462000, status: 'OVERDUE' }] } },
  { tag: 'Citizen', method: 'post', path: '/payments/initialize', auth: 'public', tenant: 'state', summary: 'Start a payment',
    description: 'Returns where to send the payer. Paystack: redirect to `authorizationUrl`. Remita: POST `post.fields` to `post.url`. 409 if the bill is already paid.',
    body: { required: ['billId'], properties: { billId: { type: 'string', description: '24-character bill id', example: '66f1a2b3c4d5e6f7a8b9c0d1' }, email: { type: 'string', format: 'email' } }, example: { billId: '66f1a2b3c4d5e6f7a8b9c0d1', email: 'owner@example.com' } },
    example: { authorizationUrl: 'https://checkout.paystack.com/abc123', reference: 'SLR-…' } },
  { tag: 'Citizen', method: 'get', path: '/payments/status/{reference}', auth: 'public', summary: 'Payment status', description: 'Poll after the payer returns. `receiptNo` appears once the payment is confirmed.',
    pathParams: [['reference', 'Payment reference from the return URL', 'SLR-REF']], example: { status: 'SUCCESS', amountKobo: 5462000, receiptNo: 'SLR-BN-2026-A1B2C3D4', pdfPath: '/api/v1/receipts/SLR-BN-2026-A1B2C3D4/pdf' } },
  { tag: 'Citizen', method: 'get', path: '/receipts/verify/{receiptNo}', auth: 'public', summary: 'Verify a receipt', description: 'What the QR code on a receipt opens. Owner details are not returned.',
    pathParams: [['receiptNo', 'Receipt number', 'SLR-BN-2026-A1B2C3D4']], example: { valid: true, receiptNo: 'SLR-BN-2026-A1B2C3D4', issuedAt: '2026-11-20T10:00:00.000Z', state: 'Benue', fileNo: 'BN/MK/0012/2004', year: 2026, amountKobo: 5412000, pdfPath: '/api/v1/receipts/SLR-BN-2026-A1B2C3D4/pdf' } },
  { tag: 'Citizen', method: 'get', path: '/receipts/{receiptNo}/pdf', auth: 'public', summary: 'Download a receipt (PDF)', pathParams: [['receiptNo', 'Receipt number', 'SLR-BN-2026-A1B2C3D4']], binary: 'application/pdf' },

  // ---- Titles
  { tag: 'Titles', method: 'get', path: '/titles', auth: 'staff', tenant: 'staff', summary: 'List titles', description: 'Officers see only their own LGA.',
    query: [['q', 'string', 'Search file number or holder'], ['status', 'string', 'Filter by status', { enum: ['ACTIVE', 'INACTIVE', 'REVOKED', 'NEEDS_REVIEW'] }], lgaId, ...page],
    example: { total: 1, limit: 25, items: [{ id: '66f2…', fileNo: 'BN/MK/0012/2004', ownerName: 'Ada Obi', phone: '08031234567', lga: 'Makurdi', landUse: 'RESIDENTIAL', plotSizeSqm: 600, annualRentKobo: 4510000, rentSource: 'FILE', status: 'ACTIVE', reviewFlags: [] }] } },
  { tag: 'Titles', method: 'post', path: '/titles', auth: 'staff', tenant: 'staff', summary: 'Add one title by hand',
    description: 'For a title that is not in the GIS or a file. It follows the same rules as an import: file number, LGA and land use are checked, phone is normalised, and rent is calculated from the rate card when you leave it out. A title with a rent is ACTIVE and gets this year’s bill at once, so the owner can find it and pay online. A title with no rent and nothing to calculate it from is saved as NEEDS_REVIEW and is not billed until someone sets a rent. 409 if the file number already exists. Officers can only add titles in their own LGA.',
    body: { required: ['fileNo', 'lgaId', 'landUse'], properties: { fileNo: { type: 'string', description: 'As written on the title document' }, ownerName: { type: 'string' }, phone: { type: 'string', description: 'Nigerian number, e.g. 08031234567' }, lgaId: { type: 'string', description: '24-character LGA id (from GET /reference/states/{code}/lgas)' }, landUse: { type: 'string', description: 'One of the state’s land uses, e.g. RESIDENTIAL' }, plotSizeSqm: { type: 'number', description: 'Used to calculate rent when none is given' }, annualRentNaira: { type: 'number', description: 'Leave out to calculate from the rate card' } },
      example: { fileNo: 'BN/MK/0012/2004', ownerName: 'Ada Obi', phone: '08031234567', lgaId: '66e1a2b3c4d5e6f7a8b9c0d1', landUse: 'RESIDENTIAL', plotSizeSqm: 600 } },
    status: 201, example: { id: '66f2…', fileNo: 'BN/MK/0012/2004', ownerName: 'Ada Obi', phone: '08031234567', lga: 'Makurdi', landUse: 'RESIDENTIAL', plotSizeSqm: 600, annualRentKobo: 2400000, rentSource: 'CALCULATED', status: 'ACTIVE', reviewFlags: [], billCreated: true } },
  { tag: 'Titles', method: 'patch', path: '/titles/{id}', auth: 'staff', tenant: 'staff', summary: 'Fix a title', description: 'Set rent, owner, phone, land use or status, typically for a title held back as NEEDS_REVIEW. Setting a rent activates it. Officers: own LGA only.',
    pathParams: [['id', 'Title id', '66f2a2b3c4d5e6f7a8b9c0d1']],
    body: { properties: { annualRentNaira: { type: 'number' }, ownerName: { type: 'string' }, phone: { type: 'string' }, landUse: { type: 'string' }, status: { type: 'string', enum: ['ACTIVE', 'INACTIVE', 'REVOKED'] } }, example: { annualRentNaira: 45000, status: 'ACTIVE' } }, example: { ok: true } },
  { tag: 'Titles', method: 'post', path: '/titles/import/inspect', auth: 'staff', tenant: 'staff', summary: 'Read a file’s columns',
    description: 'Step 1 of an import. Reads a CSV, Excel, GeoJSON or zipped shapefile and suggests how its columns map onto SLIRMS fields. Nothing is saved.',
    multipart: [['file', 'file', 'CSV, .xlsx, .geojson or .zip shapefile (up to 30 MB)']], example: { format: 'csv', rowCount: 3, headers: ['PLOT_NO', 'OWNER', 'LGA_NAME', 'LANDUSE'], hasGeometry: false, suggestedMapping: { fields: { file_no: 'PLOT_NO' } }, rentRatesConfigured: 1 } },
  { tag: 'Titles', method: 'post', path: '/titles/bulk-upload', auth: 'staff', tenant: 'staff', summary: 'Import titles',
    description: 'Run with `dry_run=true` first to get a report; nothing is saved until you repeat the call with `dry_run=false`. Returns 422 with the report if every row was rejected.',
    query: [['dry_run', 'string', 'true = report only', { enum: ['true', 'false'], default: 'false' }], ['on_duplicate', 'string', 'When a file number already exists', { enum: ['skip', 'update'], default: 'skip' }], ['mapping_name', 'string', 'Use a saved mapping by name']],
    multipart: [['file', 'file', 'The data file'], ['mapping', 'text', 'JSON mapping (see GET /titles/import-mappings). Optional: best guess if omitted.'], ['save_mapping_as', 'text', 'Save the mapping under this name']],
    example: { dryRun: true, totalRows: 3, validRows: 2, rejectedRows: 1, inserted: 0, updated: 0, skippedExisting: 0, needsReview: 1, expectedAnnualRevenueKobo: 9020000, unmapped: { lga: [], landUse: [] }, preview: [], errors: [] } },
  { tag: 'Titles', method: 'get', path: '/titles/bulk-upload/template', auth: 'staff', summary: 'Download the CSV template', binary: 'text/csv' },
  { tag: 'Titles', method: 'get', path: '/titles/import-mappings', auth: 'staff', tenant: 'staff', summary: 'Saved import mappings', example: [{ name: 'Benue GIS export', config: { fields: { file_no: 'PLOT_NO' } } }] },
  { tag: 'Titles', method: 'delete', path: '/titles/import-mappings/{name}', auth: 'admin', tenant: 'staff', summary: 'Delete a saved mapping', pathParams: [['name', 'Mapping name', 'Benue GIS export']], example: { ok: true } },

  // ---- Billing
  { tag: 'Billing', method: 'get', path: '/billing/preview', auth: 'admin', tenant: 'staff', summary: 'Preview bill generation', description: 'How many bills a run for this year would create.', query: [year],
    example: { year: 2026, billableTitles: 30, alreadyBilled: 20, toCreate: 10, needsReview: 1 } },
  { tag: 'Billing', method: 'post', path: '/billing/generate', auth: 'admin', tenant: 'staff', summary: 'Generate bills', description: 'Creates the year’s bills for titles that have none. Safe to repeat. Bills are also created automatically on 1 January.',
    body: { properties: { year: { type: 'integer' }, notify: { type: 'boolean', description: 'Also text each owner their bill' } }, example: { year: 2026, notify: false } }, example: { year: 2026, created: 10, notifying: false } },

  // ---- Payments
  { tag: 'Payments', method: 'get', path: '/payments', auth: 'staff', tenant: 'staff', summary: 'List payments', description: 'Newest first. Officers see only their own LGA. MISMATCH = the amount received differed from the bill.',
    query: [['status', 'string', 'Filter by status', { enum: ['PENDING', 'SUCCESS', 'FAILED', 'MISMATCH'] }], ...page],
    example: { total: 1, limit: 25, items: [{ id: '66f3…', reference: 'SLR-…', status: 'SUCCESS', amountPaidKobo: 5462000, penaltyKobo: 902000, convenienceFeeKobo: 50000, paidAt: '2026-11-27T09:00:00.000Z', fileNo: 'BN/MK/0012/2004', lga: 'Makurdi', year: 2026 }] } },
  { tag: 'Payments', method: 'post', path: '/webhooks/paystack', auth: 'public', summary: 'Paystack webhook', description: 'Called by Paystack, not by apps. The `x-paystack-signature` header (HMAC-SHA512 of the raw body) is verified.', body: { properties: { event: { type: 'string' }, data: { type: 'object' } }, example: { event: 'charge.success', data: { reference: 'SLR-…' } } }, example: {} },
  { tag: 'Payments', method: 'post', path: '/webhooks/remita', auth: 'public', summary: 'Remita notification', description: 'Called by Remita. The payload is not signed, so it is never trusted: it only says which payment to re-check against Remita’s own status API.', body: { properties: {}, example: [{ rrr: '280007123456' }] }, example: {} },

  // ---- Dashboard
  { tag: 'Dashboard', method: 'get', path: '/dashboard/igr-summary', auth: 'staff', tenant: 'staff', summary: 'Revenue summary', description: 'Expected vs collected, by LGA and by month, plus the latest payments. Officers see their own LGA.', query: [year, lgaId],
    example: { year: 2026, totals: { billCount: 150, paidCount: 93, expectedKobo: 9840000000, collectedKobo: 6120000000 }, overdue: { count: 41, baseKobo: 1200000000 }, byLga: [], monthly: [], liveFeed: [] } },
  { tag: 'Dashboard', method: 'get', path: '/dashboard/defaulters', auth: 'staff', tenant: 'staff', summary: 'Defaulters', description: 'Unpaid bills past their due date, with today’s penalty, largest first. Use `format=csv` to download.',
    query: [year, lgaId, ['format', 'string', 'json or csv', { enum: ['json', 'csv'], default: 'json' }], ...page],
    example: { total: 1, limit: 25, items: [{ billId: '66f1…', fileNo: 'BN/MK/0012/2004', ownerName: 'Ada Obi', phone: null, lga: 'Makurdi', year: 2026, dueDate: '2026-03-31T22:59:59.000Z', baseKobo: 4510000, penaltyKobo: 902000, totalKobo: 5412000 }] } },

  // ---- Settings
  { tag: 'Settings', method: 'get', path: '/settings/state', auth: 'staff', tenant: 'staff', summary: 'State settings', example: { code: 'BN', name: 'Benue', displayName: 'Benue State', isActive: true, penaltyRatePercent: 10, dueMonth: 3, dueDay: 31, feeKind: 'FLAT', feeValue: 500, landUses: ['RESIDENTIAL', 'COMMERCIAL'] } },
  { tag: 'Settings', method: 'put', path: '/settings/state', auth: 'super', tenant: 'staff', summary: 'Update state settings', description: 'Go live, due date, late penalty, convenience fee, land uses. Applies to bills and payments from now on.',
    body: { properties: { displayName: { type: 'string' }, isActive: { type: 'boolean' }, penaltyRatePercent: { type: 'number' }, dueMonth: { type: 'integer', minimum: 1, maximum: 12 }, dueDay: { type: 'integer', minimum: 1, maximum: 31 }, feeKind: { type: 'string', enum: ['FLAT', 'PERCENT'] }, feeValue: { type: 'number', description: 'FLAT: naira. PERCENT: percent of rent + penalty.' }, landUses: { type: 'array', items: { type: 'string' } } }, example: { isActive: true, penaltyRatePercent: 10, dueMonth: 3, dueDay: 31 } }, example: { ok: true } },
  { tag: 'Settings', method: 'get', path: '/settings/rent-rates', auth: 'staff', tenant: 'staff', summary: 'Rent rate card', example: [{ landUse: 'RESIDENTIAL', lgaId: null, lga: null, ratePerSqmNaira: 50, minimumNaira: 20000 }] },
  { tag: 'Settings', method: 'put', path: '/settings/rent-rates', auth: 'admin', tenant: 'staff', summary: 'Replace the rent rate card', description: 'Rent = plot size × rate, never below the minimum. An LGA rate overrides the state-wide rate. Applies to future imports.',
    body: { required: ['rates'], properties: { rates: { type: 'array', items: { type: 'object', required: ['landUse', 'ratePerSqmNaira'], properties: { landUse: { type: 'string' }, lgaId: { type: 'string', description: 'Omit for a state-wide rate' }, ratePerSqmNaira: { type: 'number' }, minimumNaira: { type: 'number' } } } } }, example: { rates: [{ landUse: 'RESIDENTIAL', ratePerSqmNaira: 50, minimumNaira: 20000 }] } }, example: { ok: true } },
  { tag: 'Settings', method: 'get', path: '/settings/payment', auth: 'staff', tenant: 'staff', summary: 'Payment settings', description: 'The account number is masked.', example: { paymentProvider: 'paystack', tsaBank: 'CBN', tsaBankCode: '058', tsaAccountMasked: '******7890', paystackSubaccountSet: false, available: { paystack: true, remita: false } } },
  { tag: 'Settings', method: 'put', path: '/settings/payment', auth: 'super', tenant: 'staff', summary: 'Update payment settings', description: 'Changes where citizens’ money is paid. Omitted fields keep their current value.',
    body: { required: ['paymentProvider'], properties: { paymentProvider: { type: 'string', enum: ['paystack', 'remita'] }, tsaBank: { type: 'string' }, tsaBankCode: { type: 'string', description: '3 to 6 digits' }, tsaAccount: { type: 'string', description: '10 digits' }, paystackSubaccountCode: { type: 'string' } }, example: { paymentProvider: 'paystack', tsaBank: 'CBN', tsaBankCode: '058', tsaAccount: '0123456789' } }, example: { ok: true } },

  // ---- Users
  { tag: 'Users', method: 'get', path: '/users', auth: 'admin', tenant: 'staff', summary: 'List staff', example: [{ id: '66f4…', name: 'Makurdi Officer', email: 'officer.bn@slirms.test', role: 'OFFICER', isActive: true, lga: 'Makurdi', mustChangePassword: true, lastLoginAt: null }] },
  { tag: 'Users', method: 'post', path: '/users', auth: 'admin', tenant: 'staff', summary: 'Add a staff account', description: 'The temporary password is returned once and never again; the person must replace it at first sign-in. State admins can create officers; only SUPER_ADMIN can create state admins.',
    body: { required: ['name', 'email', 'role'], properties: { name: { type: 'string' }, email: { type: 'string', format: 'email' }, role: { type: 'string', enum: ['STATE_ADMIN', 'OFFICER'] }, lgaId: { type: 'string', description: 'Required for officers' } }, example: { name: 'Ada Obi', email: 'ada@example.org', role: 'OFFICER', lgaId: '66e1a2b3c4d5e6f7a8b9c0d1' } },
    example: { id: '66f5…', email: 'ada@example.org', temporaryPassword: 'Temp-pass-8841' } },
  { tag: 'Users', method: 'patch', path: '/users/{id}', auth: 'admin', tenant: 'staff', summary: 'Update or deactivate a staff account', description: 'Deactivating signs the person out immediately.', pathParams: [['id', 'User id', '66f4a2b3c4d5e6f7a8b9c0d1']],
    body: { properties: { name: { type: 'string' }, role: { type: 'string', enum: ['STATE_ADMIN', 'OFFICER'] }, lgaId: { type: 'string', nullable: true }, isActive: { type: 'boolean' } }, example: { isActive: false } }, example: { ok: true } },
  { tag: 'Users', method: 'post', path: '/users/{id}/reset-password', auth: 'admin', tenant: 'staff', summary: 'Reset a password', description: 'Returns a new temporary password once and signs the person out.', pathParams: [['id', 'User id', '66f4a2b3c4d5e6f7a8b9c0d1']], example: { temporaryPassword: 'Reset-pass-1177' } },

  // ---- GIS
  { tag: 'GIS', method: 'get', path: '/gis/sources', auth: 'admin', tenant: 'staff', summary: 'List GIS connections', description: 'Stored credentials are never returned; `auth.hasSecret` says whether one exists.',
    example: [{ id: '66f6…', name: 'Benue parcels', type: 'ARCGIS', url: 'https://gis.example.org/arcgis/rest/services/Parcels/FeatureServer/0', schedule: 'NIGHTLY', enabled: true, flagMissing: true, auth: { type: 'NONE', hasSecret: false }, running: false, lastRunAt: null, lastStatus: null }] },
  { tag: 'GIS', method: 'post', path: '/gis/sources', auth: 'super', tenant: 'staff', summary: 'Connect a GIS', description: 'Run /gis/sources/test first. Do not put a token in the URL; use `auth.secret` (stored encrypted).',
    body: { required: ['name', 'type', 'url'], properties: { name: { type: 'string' }, type: { type: 'string', enum: ['ARCGIS', 'WFS', 'URL'] }, url: { type: 'string' }, options: { type: 'object', properties: { where: { type: 'string' }, typeName: { type: 'string' }, pageSize: { type: 'integer' } } }, auth: { type: 'object', properties: { type: { type: 'string', enum: ['NONE', 'BEARER', 'BASIC', 'HEADER', 'ARCGIS_TOKEN'] }, headerName: { type: 'string' }, username: { type: 'string' }, secret: { type: 'string' } } }, mapping: mappingBody, schedule: { type: 'string', enum: ['MANUAL', 'NIGHTLY'] }, flagMissing: { type: 'boolean' }, enabled: { type: 'boolean' } },
      example: { name: 'Benue parcels', type: 'ARCGIS', url: 'https://gis.example.org/arcgis/rest/services/Parcels/FeatureServer/0', auth: { type: 'NONE' }, mapping: { fields: { file_no: 'PLOT_NO', lga: 'LGA', land_use: 'LANDUSE' } }, schedule: 'MANUAL' } }, example: { id: '66f6…' }, status: 201 },
  { tag: 'GIS', method: 'put', path: '/gis/sources/{id}', auth: 'super', tenant: 'staff', summary: 'Edit a GIS connection', description: 'Same body as creating. Leave `auth.secret` out to keep the stored credential; send `auth.clearSecret: true` to remove it.', pathParams: [['id', 'Source id', '66f6a2b3c4d5e6f7a8b9c0d1']],
    body: { properties: { name: { type: 'string' }, type: { type: 'string' }, url: { type: 'string' } }, example: { name: 'Benue parcels', type: 'ARCGIS', url: 'https://gis.example.org/arcgis/rest/services/Parcels/FeatureServer/0', schedule: 'NIGHTLY' } }, example: { ok: true } },
  { tag: 'GIS', method: 'delete', path: '/gis/sources/{id}', auth: 'super', tenant: 'staff', summary: 'Remove a GIS connection', description: 'Existing titles are kept.', pathParams: [['id', 'Source id', '66f6a2b3c4d5e6f7a8b9c0d1']], example: { ok: true } },
  { tag: 'GIS', method: 'post', path: '/gis/sources/test', auth: 'super', tenant: 'staff', summary: 'Test a GIS connection', description: 'Fetches a small sample and suggests a mapping. Nothing is saved. Pass `sourceId` to reuse a stored credential.',
    body: { required: ['type', 'url'], properties: { type: { type: 'string', enum: ['ARCGIS', 'WFS', 'URL'] }, url: { type: 'string' }, options: { type: 'object' }, auth: { type: 'object' }, sourceId: { type: 'string' } }, example: { type: 'ARCGIS', url: 'https://gis.example.org/arcgis/rest/services/Parcels/FeatureServer/0', auth: { type: 'NONE' } } },
    example: { format: 'arcgis', rowCount: 5, headers: ['PLOT_NO', 'LGA', 'LANDUSE'], hasGeometry: true, suggestedMapping: { fields: { file_no: 'PLOT_NO' } } } },
  { tag: 'GIS', method: 'post', path: '/gis/sources/{id}/sync', auth: 'admin', tenant: 'staff', summary: 'Start a sync', description: 'Returns 202 immediately; poll /gis/runs. Use `dry_run=true` to preview without saving. Safety checks can stop a sync that would change too much; only SUPER_ADMIN may `force`.',
    pathParams: [['id', 'Source id', '66f6a2b3c4d5e6f7a8b9c0d1']], query: [['dry_run', 'string', 'true = preview only', { enum: ['true', 'false'], default: 'false' }], ['force', 'string', 'Override safety checks (SUPER_ADMIN)', { enum: ['true', 'false'], default: 'false' }]],
    body: { properties: {}, example: {} }, example: { runId: '66f7…' }, status: 202 },
  { tag: 'GIS', method: 'get', path: '/gis/runs', auth: 'admin', tenant: 'staff', summary: 'Recent sync runs', query: [['source_id', 'string', 'Only this source'], ['limit', 'integer', '1 to 50', { default: 15 }]],
    example: [{ id: '66f7…', sourceId: '66f6…', trigger: 'MANUAL', dryRun: false, status: 'SUCCESS', startedAt: '2026-11-27T01:00:00.000Z', finishedAt: '2026-11-27T01:01:00.000Z', counts: { fetched: 120, created: 5, updated: 7, unchanged: 106, missing: 1, rejected: 2 } }] },
  { tag: 'GIS', method: 'get', path: '/gis/runs/{id}', auth: 'admin', tenant: 'staff', summary: 'One sync run in detail', description: 'Counts, the first 100 changes (before/after) and the rows that could not be used.', pathParams: [['id', 'Run id', '66f7a2b3c4d5e6f7a8b9c0d1']],
    example: { id: '66f7…', status: 'SUCCESS', counts: {}, guard: null, error: null, changes: [{ fileNo: 'BN/MK/0001/2004', fields: ['annualRentKobo'], before: { annualRentKobo: 4000000 }, after: { annualRentKobo: 4510000 } }], errors: [] } },
];
