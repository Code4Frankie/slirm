import crypto from 'crypto';
import { env } from '../../config/env';
import { AppError } from '../../utils/http';
import { InitializeInput, InitializeResult, PaymentProvider, VerifyInput, VerifyResult } from './PaymentProvider';

const BASE = 'https://api.paystack.co';

async function call(path: string, init?: RequestInit) {
  if (!env.PAYSTACK_SECRET) throw new AppError(500, 'PAYSTACK_SECRET not configured');
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${env.PAYSTACK_SECRET}`, 'Content-Type': 'application/json' },
  });
  const json: any = await res.json();
  if (!res.ok || !json.status) throw new AppError(502, `Paystack: ${json.message ?? res.statusText}`);
  return json.data;
}

export const paystack: PaymentProvider & { verifyWebhookSignature(rawBody: Buffer, signature: string | undefined): boolean } = {
  name: 'paystack',

  async initialize(i: InitializeInput): Promise<InitializeResult> {
    const data = await call('/transaction/initialize', {
      method: 'POST',
      body: JSON.stringify({
        email: i.email,
        amount: i.amountKobo,
        reference: i.reference,
        callback_url: i.callbackUrl,
        metadata: i.metadata,
        ...(i.subaccount ? { subaccount: i.subaccount, transaction_charge: i.transactionChargeKobo ?? 0 } : {}),
      }),
    });
    return { authorizationUrl: data.authorization_url, accessCode: data.access_code, reference: data.reference };
  },

  async verify({ reference }: VerifyInput): Promise<VerifyResult> {
    const d = await call(`/transaction/verify/${encodeURIComponent(reference)}`);
    return {
      success: d.status === 'success',
      failed: d.status === 'failed' || d.status === 'abandoned',
      amountKobo: d.amount,
      reference: d.reference,
      paidAt: d.paid_at ? new Date(d.paid_at) : undefined,
    };
  },

  verifyWebhookSignature(rawBody: Buffer, signature: string | undefined) {
    if (!signature || !env.PAYSTACK_SECRET) return false;
    const expected = crypto.createHmac('sha512', env.PAYSTACK_SECRET).update(rawBody).digest('hex');
    const a = Buffer.from(expected);
    const b = Buffer.from(signature);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  },
};
