// Shared by the upload flow and the GIS sync setup: how a file's/GIS's columns map onto SLIRMS fields.
export const FIELDS = [
  { key: 'file_no', label: 'File number', required: true },
  { key: 'gis_id', label: 'GIS parcel ID' },
  { key: 'owner_name', label: 'Owner name' },
  { key: 'phone', label: 'Phone' },
  { key: 'lga', label: 'LGA', required: true },
  { key: 'land_use', label: 'Land use', required: true },
  { key: 'plot_size', label: 'Plot size', hint: 'Measured from the parcel shape if missing' },
  { key: 'annual_rent', label: 'Annual rent', hint: 'Calculated from the rate card if not in the file' },
  { key: 'title_status', label: 'Title status', hint: 'Revoked or expired titles are not billed' },
];

/** A fresh, empty mapping (never share one object between uses). */
export const emptyMapping = () => ({ fields: {}, lgaAliases: {}, landUseAliases: {}, rentMode: 'FILE_ELSE_CALCULATED', rentUnit: 'NAIRA', plotSizeUnit: 'SQM' });

const nonEmpty = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v));
/** What the API receives: blank choices removed. */
export const clean = (m) => ({
  ...m,
  fields: nonEmpty(m.fields),
  defaultLga: m.defaultLga || undefined,
  defaultLandUse: m.defaultLandUse || undefined,
  lgaAliases: nonEmpty(m.lgaAliases),
  landUseAliases: nonEmpty(m.landUseAliases),
});

/** Which required fields are still unmapped (a default LGA / land use counts as mapped). */
export const missingRequired = (m) =>
  FIELDS.filter((f) => f.required && !m.fields[f.key] && !(f.key === 'lga' && m.defaultLga) && !(f.key === 'land_use' && m.defaultLandUse));
