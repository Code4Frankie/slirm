import 'dotenv/config';
import crypto from 'crypto';
import { AppError } from '../../utils/http';
import { InitializeInput, InitializeResult, PaymentProvider, VerifyInput, VerifyResult } from './PaymentProvider';

// Remita (RRR) integration. Government collections in Nigeria commonly run on Remita, which can split a payment
// between the state's TSA account and ours. Built from Remita's published API as used by their public SDKs:
// TEST AGAINST REMITA'S DEMO ENVIRONMENT BEFORE GOING LIVE (see README).

const cfg = () => {
  const live = process.env.REMITA_ENV === 'live';
  return {
    merchantId: process.env.REMITA_MERCHANT_ID ?? '',
    serviceTypeId: process.env.REMITA_SERVICE_TYPE_ID ?? '',
    apiKey: process.env.REMITA_API_KEY ?? '',
    base: live ? 'https://login.remita.net/remita' : 'https://remitademo.net/remita',
    feeAccount: process.env.REMITA_FEE_ACCOUNT ?? '',
    feeBankCode: process.env.REMITA_FEE_BANK_CODE ?? '',
  };
};
const configured = () => { const c = cfg(); return !!(c.merchantId && c.serviceTypeId && c.apiKey); };

export const sha512 = (s: string) => crypto.createHash('sha512').update(s).digest('hex');

/** Remita amounts are in naira. The same string must be hashed and sent, so format it in exactly one place. */
export const remitaAmount = (kobo: number) => (kobo % 100 === 0 ? String(kobo / 100) : (kobo / 100).toFixed(2));

/** Request signature for generating an RRR. */
export const initHash = (c: { merchantId: string; serviceTypeId: string; apiKey: string }, orderId: string, amount: string) =>
  sha512(c.merchantId + c.serviceTypeId + orderId + amount + c.apiKey);
/** Hash for the checkout page: merchantId + rrr + apiKey. */
export const checkoutHash = (merchantId: string, rrr: string, apiKey: string) => sha512(merchantId + rrr + apiKey);
/** Hash for the status check: rrr + apiKey + merchantId. */
export const statusHash = (rrr: string, apiKey: string, merchantId: string) => sha512(rrr + apiKey + merchantId);

/** Remita answers some calls as JSONP, e.g. `jsonp ({"RRR":"..."})`. Accepts that or plain JSON. */
export function parseRemitaBody(text: string): any {
  const m = text.match(/^\s*jsonp\s*\(([\s\S]*)\)\s*;?\s*$/);
  return JSON.parse(m ? m[1] : text);
}

export interface LineItem {
  lineItemsId: string; beneficiaryName: string; beneficiaryAccount: string; bankCode: string; beneficiaryAmount: string; deductFeeFrom: '0' | '1';
}
/** Rent to the state's TSA, our convenience fee to our account. Exactly one line carries Remita's own charge
 *  (deductFeeFrom = 1): ours when there is a fee line, so the state receives the full rent. */
export function buildLineItems(a: { rentKobo: number; feeKobo: number; tsa: { account: string; bankCode: string; name: string }; fee?: { account: string; bankCode: string } }): LineItem[] {
  const hasFee = a.feeKobo > 0 && !!a.fee?.account;
  const items: LineItem[] = [{
    lineItemsId: '1', beneficiaryName: a.tsa.name, beneficiaryAccount: a.tsa.account, bankCode: a.tsa.bankCode,
    beneficiaryAmount: remitaAmount(a.rentKobo), deductFeeFrom: hasFee ? '0' : '1',
  }];
  if (hasFee) items.push({
    lineItemsId: '2', beneficiaryName: 'FrankieCode Solutions', beneficiaryAccount: a.fee!.account, bankCode: a.fee!.bankCode,
    beneficiaryAmount: remitaAmount(a.feeKobo), deductFeeFrom: '1',
  });
  return items;
}

const SUCCESS = new Set(['00', '01']);

export const remita: PaymentProvider = {
  name: 'remita',

  async initialize(i: InitializeInput): Promise<InitializeResult> {
    if (!configured()) throw new AppError(500, 'Remita is not configured');
    const c = cfg();
    const amount = remitaAmount(i.amountKobo);
    const lineItems = i.split && c.feeAccount
      ? buildLineItems({ rentKobo: i.split.rentKobo, feeKobo: i.split.feeKobo, tsa: { account: i.split.tsaAccount, bankCode: i.split.tsaBankCode, name: i.split.tsaName }, fee: { account: c.feeAccount, bankCode: c.feeBankCode } })
      : i.split && i.split.feeKobo === 0
        ? buildLineItems({ rentKobo: i.split.rentKobo, feeKobo: 0, tsa: { account: i.split.tsaAccount, bankCode: i.split.tsaBankCode, name: i.split.tsaName } })
        : undefined;

    const res = await fetch(`${c.base}/exapp/api/v1/send/api/echannelsvc/merchant/api/paymentinit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `remitaConsumerKey=${c.merchantId},remitaConsumerToken=${initHash(c, i.reference, amount)}`,
      },
      body: JSON.stringify({
        serviceTypeId: c.serviceTypeId, amount, orderId: i.reference,
        payerName: i.payerName || 'Land owner', payerEmail: i.email, payerPhone: i.payerPhone ?? '',
        description: i.description ?? 'Land rent', ...(lineItems ? { lineItems } : {}),
      }),
      signal: AbortSignal.timeout(20_000),
    });
    let body: any = {};
    try { body = parseRemitaBody(await res.text()); } catch { /* an HTML error page: fall through to the failure below */ }
    if (!res.ok || !body.RRR) throw new AppError(502, `Remita: ${body.status ?? body.message ?? res.statusText}`);

    return {
      reference: i.reference,
      providerRef: String(body.RRR),
      post: {
        url: `${c.base}/ecomm/finalize.reg`,
        fields: {
          merchantId: c.merchantId,
          hash: checkoutHash(c.merchantId, String(body.RRR), c.apiKey),
          rrr: String(body.RRR),
          ...(i.callbackUrl ? { responseurl: i.callbackUrl } : {}),
        },
      },
    };
  },

  async verify({ providerRef }: VerifyInput): Promise<VerifyResult> {
    if (!providerRef) return { success: false, amountKobo: 0, reference: '' }; // no RRR yet: still pending
    if (!configured()) throw new AppError(500, 'Remita is not configured');
    const c = cfg();
    const res = await fetch(`${c.base}/ecomm/${c.merchantId}/${providerRef}/${statusHash(providerRef, c.apiKey, c.merchantId)}/status.reg`, { signal: AbortSignal.timeout(20_000) });
    const d = parseRemitaBody(await res.text());
    const paid = new Date(d.paymentDate ?? d.transactiondate ?? '');
    return {
      success: SUCCESS.has(String(d.status)),
      amountKobo: Math.round(Number(d.amount ?? 0) * 100),
      reference: String(d.orderId ?? ''),
      paidAt: isNaN(paid.getTime()) ? undefined : paid,
    };
  },
};
