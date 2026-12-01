import crypto from 'crypto';
import { env } from '../config/env';
import { Bill } from '../models/Bill';
import { Lga } from '../models/Lga';
import { Payment } from '../models/Payment';
import { Receipt } from '../models/Receipt';
import { State } from '../models/State';
import { Title } from '../models/Title';
import { maskName } from '../utils/mask';
import { ReceiptPdfData, renderReceiptPdf } from './receiptPdf';
import { cloudinaryEnabled, uploadPdf } from './storage';

export const receiptVerifyUrl = (receiptNo: string) => `${env.VERIFY_BASE_URL.replace(/\/+$/, '')}/${receiptNo}`;

/** Creates the receipt record. Idempotent: a webhook retry returns the receipt that already exists. */
export async function issueReceipt(args: { stateId: string; stateCode: string; billId: string; paymentId: string; year: number }) {
  const existing = await Receipt.findOne({ billId: args.billId });
  if (existing) return existing;
  const receiptNo = `SLR-${args.stateCode}-${args.year}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  try {
    return await Receipt.create({
      stateId: args.stateId, billId: args.billId, paymentId: args.paymentId, receiptNo,
      qrCodeUrl: receiptVerifyUrl(receiptNo), // the address encoded in the QR code
    });
  } catch (e: any) {
    if (e?.code === 11000) return Receipt.findOne({ billId: args.billId }); // concurrent webhook delivery
    throw e;
  }
}

/** Gathers everything the PDF shows. Returns null if the receipt (or what it points at) does not exist. */
export async function loadReceiptPdfData(receiptNo: string): Promise<ReceiptPdfData | null> {
  const receipt = await Receipt.findOne({ receiptNo }).lean();
  if (!receipt) return null;
  const bill = await Bill.findById(receipt.billId).lean();
  if (!bill) return null;
  const [title, state, payment] = await Promise.all([
    Title.findById(bill.titleId).lean(),
    State.findById(receipt.stateId).lean(),
    receipt.paymentId ? Payment.findById(receipt.paymentId).lean() : Payment.findOne({ billId: bill._id, status: 'SUCCESS' }).lean(),
  ]);
  if (!title || !state || !payment) return null;
  const lga = await Lga.findById(title.lgaId).lean();
  const paidAt = payment.paidAt ?? receipt.issuedAt ?? new Date();
  return {
    receiptNo: receipt.receiptNo,
    stateName: state.branding?.displayName ?? state.name,
    fileNo: title.fileNo,
    ownerMasked: maskName(title.ownerName ?? ''),
    lga: lga?.name ?? '',
    landUse: title.landUse,
    year: bill.year,
    rentKobo: bill.baseAmountKobo,
    penaltyKobo: payment.penaltyKobo ?? 0,
    feeKobo: payment.convenienceFeeKobo ?? 0,
    totalKobo: payment.amountPaidKobo,
    reference: payment.reference,
    paidAt,
    issuedAt: receipt.issuedAt ?? paidAt,
    verifyUrl: receiptVerifyUrl(receipt.receiptNo),
  };
}

/** The canonical download: always rendered from the database, so it works without Cloudinary
 *  and never depends on a file surviving on the server's disk. */
export async function renderReceiptByNo(receiptNo: string): Promise<Buffer | null> {
  const data = await loadReceiptPdfData(receiptNo);
  return data ? renderReceiptPdf(data) : null;
}

/** Best-effort archive copy on Cloudinary. Never throws into the payment flow. */
export async function archiveReceiptPdf(receiptNo: string): Promise<string | null> {
  if (!cloudinaryEnabled()) return null;
  const pdf = await renderReceiptByNo(receiptNo);
  if (!pdf) return null;
  const url = await uploadPdf(pdf, `${receiptNo}.pdf`);
  await Receipt.updateOne({ receiptNo }, { pdfUrl: url });
  return url;
}
