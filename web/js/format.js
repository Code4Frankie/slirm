/** Amounts are held in kobo (integers) everywhere; convert only for display. */
export const naira = (kobo, opts = {}) =>
  '₦' + ((kobo ?? 0) / 100).toLocaleString('en-NG', { minimumFractionDigits: opts.decimals ? 2 : 0, maximumFractionDigits: opts.decimals ? 2 : 0 });

/** ₦98.4M, ₦61.2K: for dashboard headline figures. */
export const nairaCompact = (kobo) => {
  const n = kobo / 100;
  if (n >= 1e9) return `₦${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `₦${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `₦${(n / 1e3).toFixed(1)}K`;
  return `₦${Math.round(n)}`;
};

export const percent = (part, whole) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

export const date = (iso) =>
  iso ? new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' }).format(new Date(iso)) : '';

export const dateTime = (iso) =>
  iso ? new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Lagos' }).format(new Date(iso)) : '';

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "NEEDS_REVIEW" -> "Needs review" */
export const sentence = (s) => (s ? s[0] + s.slice(1).toLowerCase().replace(/_/g, ' ') : '');
