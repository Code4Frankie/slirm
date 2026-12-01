/** "Terkimbi Iorfa" -> "Terkimbi I***". Public pages and receipts never show a full owner name (NDPA). */
export const maskName = (n: string) =>
  n.trim() ? n.trim().split(/\s+/).map((p, i) => (i === 0 ? p : p[0] + '***')).join(' ') : 'Owner not recorded';
