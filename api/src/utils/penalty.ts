export interface StateBillingConfig {
  penaltyRatePercent: number;
  dueMonth: number; // 1-12
  dueDay: number;
  convenienceFee: { kind: 'FLAT' | 'PERCENT'; value: number };
}

/** Due date for a billing year: the END of that day in Lagos time (WAT = UTC+1, no daylight saving), so the
 *  deadline a citizen sees (e.g. 31 March) is the deadline that is enforced. Clamps the day for short months. */
export function dueDateFor(year: number, cfg: Pick<StateBillingConfig, 'dueMonth' | 'dueDay'>): Date {
  const lastDay = new Date(Date.UTC(year, cfg.dueMonth, 0)).getUTCDate();
  return new Date(Date.UTC(year, cfg.dueMonth - 1, Math.min(cfg.dueDay, lastDay), 22, 59, 59));
}

/**
 * Simple (non-compounded) penalty: ratePercent of the base amount for every
 * month, or part of a month, after the due date. ASSUMPTION: confirm with the
 * revenue board whether it should be simple/compound and whether part-months count.
 */
export function calculatePenaltyKobo(
  baseKobo: number,
  dueDate: Date,
  ratePercent: number,
  asOf: Date = new Date(),
): number {
  if (asOf <= dueDate) return 0;
  let months =
    (asOf.getUTCFullYear() - dueDate.getUTCFullYear()) * 12 +
    (asOf.getUTCMonth() - dueDate.getUTCMonth());
  if (asOf.getUTCDate() > dueDate.getUTCDate()) months += 1;
  months = Math.max(months, 1);
  return Math.round((baseKobo * ratePercent * months) / 100);
}

export function calculateConvenienceFeeKobo(
  cfg: Pick<StateBillingConfig, 'convenienceFee'>,
  amountKobo: number,
): number {
  const { kind, value } = cfg.convenienceFee;
  return kind === 'PERCENT' ? Math.round((amountKobo * value) / 100) : Math.round(value);
}
