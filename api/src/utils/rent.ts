export interface RentRate { landUse: string; lgaId?: string; ratePerSqmKobo: number; minimumKobo: number }

/** An LGA-specific rate beats the state-wide rate for the same land use. */
export function findRate(rates: RentRate[], landUse: string, lgaId?: string): RentRate | undefined {
  const forUse = rates.filter((r) => r.landUse.toUpperCase() === landUse.toUpperCase());
  return forUse.find((r) => lgaId && r.lgaId === lgaId) ?? forUse.find((r) => !r.lgaId);
}

export type RentResult = { kobo: number } | { reason: 'NO_AREA' | 'NO_RATE' };

/** rent = max(minimum, area x rate), rounded to the nearest naira. */
export function calculateRentKobo(a: { plotSizeSqm?: number; landUse: string; lgaId?: string; rates: RentRate[] }): RentResult {
  const rate = findRate(a.rates, a.landUse, a.lgaId);
  if (!rate) return { reason: 'NO_RATE' };
  if (!a.plotSizeSqm || a.plotSizeSqm <= 0) return { reason: 'NO_AREA' }; // never guess: flag for review instead
  const kobo = Math.max(rate.minimumKobo, Math.round((a.plotSizeSqm * rate.ratePerSqmKobo) / 100) * 100);
  return kobo > 0 ? { kobo } : { reason: 'NO_RATE' };
}
