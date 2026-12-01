import { Router } from 'express';
import { Payment } from '../models/Payment';
import { finalizePayment } from '../services/paymentFinalizer';
import { paystack } from '../services/payments/paystack';
import { asyncHandler } from '../utils/http';

const router = Router();

router.post(
  '/paystack',
  asyncHandler(async (req, res) => {
    // authenticity: Paystack signs the raw body
    if (!paystack.verifyWebhookSignature(req.rawBody ?? Buffer.alloc(0), req.header('x-paystack-signature'))) return res.sendStatus(401);
    if (req.body?.event !== 'charge.success' || !req.body?.data?.reference) return res.sendStatus(200);
    await finalizePayment(String(req.body.data.reference)); // re-verifies with Paystack itself
    res.sendStatus(200);
  }),
);

// Remita notifies with an array of payments and does not sign the payload, so nothing in it is trusted:
// we only use it to know WHICH payment to re-check against Remita's own status API.
router.post(
  '/remita',
  asyncHandler(async (req, res) => {
    const items: any[] = Array.isArray(req.body) ? req.body : [req.body];
    for (const it of items.slice(0, 50)) {
      const rrr = String(it?.rrr ?? it?.RRR ?? '');
      const order = String(it?.orderRef ?? it?.orderId ?? '');
      const payment = await Payment.findOne({ provider: 'remita', $or: [...(rrr ? [{ providerRef: rrr }] : []), ...(order ? [{ reference: order }] : [])] }).select('reference').lean();
      if (payment) await finalizePayment(payment.reference).catch((e) => console.error('Remita finalize failed:', e.message));
    }
    res.sendStatus(200); // always acknowledge so Remita does not keep retrying
  }),
);

export default router;
