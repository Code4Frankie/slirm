import { Router } from 'express';
import { Bill } from '../models/Bill';
import { Receipt } from '../models/Receipt';
import { State } from '../models/State';
import { Title } from '../models/Title';
import { renderReceiptByNo } from '../services/receipt.service';
import { AppError, asyncHandler } from '../utils/http';

const router = Router();
const RECEIPT_NO = /^[A-Z0-9-]{8,40}$/;

// Public: verify a receipt (QR target). Exposes only what a verifier needs.
router.get(
  '/verify/:receiptNo',
  asyncHandler(async (req, res) => {
    const receiptNo = req.params.receiptNo.toUpperCase();
    const receipt = RECEIPT_NO.test(receiptNo) ? await Receipt.findOne({ receiptNo }).lean() : null;
    if (!receipt) throw new AppError(404, 'Receipt not found');
    const bill = await Bill.findById(receipt.billId).lean();
    const title = bill && (await Title.findById(bill.titleId).lean());
    const state = await State.findById(receipt.stateId).lean();
    res.json({
      valid: true,
      receiptNo: receipt.receiptNo,
      issuedAt: receipt.issuedAt,
      state: state?.branding?.displayName ?? state?.name,
      fileNo: title?.fileNo,
      year: bill?.year,
      amountKobo: bill ? bill.baseAmountKobo + (bill.penaltyKobo ?? 0) : undefined,
      pdfPath: `/api/v1/receipts/${receipt.receiptNo}/pdf`,
    });
  }),
);

// Public: the receipt PDF, rendered from the database each time (owner name masked).
router.get(
  '/:receiptNo/pdf',
  asyncHandler(async (req, res) => {
    const receiptNo = req.params.receiptNo.toUpperCase();
    const pdf = RECEIPT_NO.test(receiptNo) ? await renderReceiptByNo(receiptNo) : null;
    if (!pdf) throw new AppError(404, 'Receipt not found');
    res
      .type('application/pdf')
      .set('Content-Disposition', `inline; filename="receipt-${receiptNo}.pdf"`)
      .set('Cache-Control', 'public, max-age=86400')
      .send(pdf);
  }),
);

export default router;
