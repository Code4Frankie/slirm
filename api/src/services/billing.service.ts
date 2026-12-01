import { calculatePenaltyKobo } from '../utils/penalty';

/** Single source of truth for what a bill costs right now. */
export function billSummary(
  bill: { baseAmountKobo: number; dueDate: Date; status: string; penaltyKobo?: number | null },
  penaltyRatePercent: number,
  asOf = new Date(),
) {
  const paid = bill.status === 'PAID';
  const penaltyKobo = paid
    ? bill.penaltyKobo ?? 0
    : calculatePenaltyKobo(bill.baseAmountKobo, bill.dueDate, penaltyRatePercent, asOf);
  return {
    baseKobo: bill.baseAmountKobo,
    penaltyKobo,
    totalKobo: bill.baseAmountKobo + penaltyKobo,
    status: paid ? 'PAID' : asOf > bill.dueDate ? 'OVERDUE' : 'UNPAID',
  };
}
