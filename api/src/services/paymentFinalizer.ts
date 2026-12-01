import { Bill } from '../models/Bill';
import { Payment } from '../models/Payment';
import { Receipt } from '../models/Receipt';
import { State } from '../models/State';
import { notifyPaymentConfirmed } from './notifications.service';
import { getProvider } from './payments';
import { archiveReceiptPdf, issueReceipt } from './receipt.service';

export type Outcome = 'success' | 'already' | 'pending' | 'failed' | 'mismatch' | 'unknown';

/**
 * The one place a payment becomes "paid". Called by every webhook AND by the status check, so it is
 * safe to call repeatedly and concurrently:
 *   1. ask the provider (never trust a notification on its own)   2. check the amount
 *   3. atomically claim PENDING -> SUCCESS (only one caller wins)  4. mark the bill paid, issue the receipt
 * The slow, non-essential steps (PDF archive, SMS) are started but not awaited.
 */
export async function finalizePayment(reference: string): Promise<{ outcome: Outcome; receiptNo?: string }> {
  const payment = await Payment.findOne({ reference });
  if (!payment) return { outcome: 'unknown' };
  if (payment.status === 'SUCCESS') {
    const r = await Receipt.findOne({ billId: payment.billId }).lean();
    return { outcome: 'already', receiptNo: r?.receiptNo };
  }
  if (payment.status !== 'PENDING') return { outcome: payment.status === 'MISMATCH' ? 'mismatch' : 'failed' };

  const v = await getProvider(payment.provider).verify({ reference, providerRef: payment.providerRef ?? undefined });
  if (v.failed) { await Payment.updateOne({ _id: payment._id, status: 'PENDING' }, { status: 'FAILED' }); return { outcome: 'failed' }; }
  if (!v.success) return { outcome: 'pending' };
  if (v.amountKobo !== payment.amountPaidKobo) {
    await Payment.updateOne({ _id: payment._id, status: 'PENDING' }, { status: 'MISMATCH' });
    console.error('Amount mismatch for', payment.reference, v.amountKobo, payment.amountPaidKobo);
    return { outcome: 'mismatch' };
  }

  const claimed = await Payment.findOneAndUpdate(
    { _id: payment._id, status: 'PENDING' },
    { status: 'SUCCESS', paidAt: v.paidAt ?? new Date() },
    { new: true },
  );
  if (!claimed) return { outcome: 'already' }; // another request won the race and is finishing the job

  const bill = await Bill.findByIdAndUpdate(
    payment.billId,
    { status: 'PAID', paidAt: claimed.paidAt, penaltyKobo: payment.penaltyKobo },
    { new: true },
  );
  const state = await State.findById(payment.stateId).select('code');
  if (!bill || !state) return { outcome: 'success' };
  const receipt = await issueReceipt({ stateId: String(payment.stateId), stateCode: state.code, billId: String(bill._id), paymentId: String(payment._id), year: bill.year });
  if (receipt) {
    archiveReceiptPdf(receipt.receiptNo).catch((e) => console.error('Receipt archive failed:', e.message));
    notifyPaymentConfirmed(receipt.receiptNo).catch((e) => console.error('Payment notification failed:', e.message));
  }
  return { outcome: 'success', receiptNo: receipt?.receiptNo };
}
