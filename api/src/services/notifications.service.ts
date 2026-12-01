import 'dotenv/config';
import { Types } from 'mongoose';
import { Bill } from '../models/Bill';
import { Notification } from '../models/Notification';
import { Payment } from '../models/Payment';
import { Receipt } from '../models/Receipt';
import { State } from '../models/State';
import { Title } from '../models/Title';
import { calculatePenaltyKobo } from '../utils/penalty';

const cfg = () => ({
  key: process.env.TERMII_KEY,
  sender: process.env.TERMII_SENDER_ID || 'SLIRMS',
  channel: process.env.TERMII_CHANNEL === 'dnd' ? 'dnd' : 'generic',
  clientUrl: (process.env.CLIENT_URL || 'http://localhost:5173').split(',')[0].trim().replace(/\/+$/, ''),
  verifyBase: (process.env.VERIFY_BASE_URL || 'http://localhost:5173/r').replace(/\/+$/, ''),
  channels: parseChannels(process.env.NOTIFY_CHANNELS),
  waDeviceId: process.env.TERMII_WHATSAPP_DEVICE_ID,
  waTemplates: parseWhatsappTemplates(process.env.TERMII_WHATSAPP_TEMPLATES),
});

// ---------- pure helpers (unit-tested) ----------
export type Kind = 'BILL_GENERATED' | 'REMINDER' | 'OVERDUE' | 'PAYMENT_CONFIRMED';
export type Channel = 'sms' | 'whatsapp';

/** NOTIFY_CHANNELS=whatsapp,sms means: try WhatsApp first, fall back to SMS. Default: SMS only. */
export function parseChannels(v?: string): Channel[] {
  const out = (v ?? '').split(',').map((x) => x.trim().toLowerCase()).filter((x): x is Channel => x === 'sms' || x === 'whatsapp');
  return out.length ? [...new Set(out)] : ['sms'];
}

/** WhatsApp business messages must be pre-approved templates (set up in the Termii dashboard). One entry per message kind:
 *  `id` is the template id, `keys` the variables to send in the order of the template's placeholders, and `dataKeys`
 *  (optional) the template's own variable names if it does not use positional "1", "2", "3". */
export interface WhatsappSpec { id: string; keys: string[]; dataKeys?: string[] }
export function parseWhatsappTemplates(json?: string): Partial<Record<Kind, WhatsappSpec>> {
  try {
    const raw = JSON.parse(json || '{}');
    const out: Partial<Record<Kind, WhatsappSpec>> = {};
    for (const k of ['BILL_GENERATED', 'REMINDER', 'OVERDUE', 'PAYMENT_CONFIRMED'] as Kind[]) {
      const e = raw?.[k];
      if (e && typeof e.id === 'string' && Array.isArray(e.keys)) out[k] = { id: e.id, keys: e.keys.map(String), dataKeys: Array.isArray(e.dataKeys) ? e.dataKeys.map(String) : undefined };
    }
    return out;
  } catch { return {}; }
}

export function whatsappBody(a: { apiKey: string; deviceId: string; to: string; spec: WhatsappSpec; vars: Record<string, string> }) {
  const data: Record<string, string> = {};
  a.spec.keys.forEach((k, i) => { data[a.spec.dataKeys?.[i] ?? String(i + 1)] = a.vars[k] ?? ''; });
  return { phone_number: a.to, device_id: a.deviceId, template_id: a.spec.id, api_key: a.apiKey, data };
}

/** 08031234567 -> 2348031234567 (Termii wants the country code, no plus sign). */
export function toTermiiNumber(phone: string): string | null {
  const d = phone.replace(/\D/g, '');
  if (/^0\d{10}$/.test(d)) return '234' + d.slice(1);
  if (/^234\d{10}$/.test(d)) return d;
  return null;
}

const ngn = (kobo: number) => 'NGN ' + Math.round(kobo / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const day = (d: Date) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Lagos' }).format(d);
export const payLink = (clientUrl: string, stateCode: string, fileNo: string) =>
  `${clientUrl}/pay?state=${stateCode}&file_no=${encodeURIComponent(fileNo)}`;

// Plain GSM-friendly text (no naira sign) to keep messages short and avoid unicode surcharges.
export const templates = {
  billGenerated: (a: { fileNo: string; year: number; amountKobo: number; dueDate: Date; link: string }) =>
    `SLIRMS: Your ${a.year} land rent for ${a.fileNo} is ${ngn(a.amountKobo)}, due ${day(a.dueDate)}. Pay: ${a.link}`,
  reminder: (a: { fileNo: string; amountKobo: number; dueDate: Date; ratePercent: number; link: string }) =>
    `SLIRMS reminder: land rent for ${a.fileNo} (${ngn(a.amountKobo)}) is due ${day(a.dueDate)}. After that a ${a.ratePercent}% monthly penalty applies. Pay: ${a.link}`,
  overdue: (a: { fileNo: string; totalKobo: number; link: string }) =>
    `SLIRMS: Land rent for ${a.fileNo} is overdue. Amount now ${ngn(a.totalKobo)} including penalty. Pay: ${a.link}`,
  paymentConfirmed: (a: { fileNo: string; year: number; paidKobo: number; receiptNo: string; verifyUrl: string }) =>
    `SLIRMS: Payment of ${ngn(a.paidKobo)} for ${a.fileNo} (${a.year}) received. Receipt ${a.receiptNo}: ${a.verifyUrl}`,
};

export interface Msg { text: string; vars: Record<string, string> }
/** Each message as plain text (SMS) plus named variables (WhatsApp templates). */
export const messages = {
  billGenerated: (a: Parameters<typeof templates.billGenerated>[0]): Msg => ({
    text: templates.billGenerated(a), vars: { fileNo: a.fileNo, year: String(a.year), amount: ngn(a.amountKobo), dueDate: day(a.dueDate), link: a.link },
  }),
  reminder: (a: Parameters<typeof templates.reminder>[0]): Msg => ({
    text: templates.reminder(a), vars: { fileNo: a.fileNo, amount: ngn(a.amountKobo), dueDate: day(a.dueDate), penaltyPercent: String(a.ratePercent), link: a.link },
  }),
  overdue: (a: Parameters<typeof templates.overdue>[0]): Msg => ({
    text: templates.overdue(a), vars: { fileNo: a.fileNo, total: ngn(a.totalKobo), link: a.link },
  }),
  paymentConfirmed: (a: Parameters<typeof templates.paymentConfirmed>[0]): Msg => ({
    text: templates.paymentConfirmed(a), vars: { fileNo: a.fileNo, year: String(a.year), paid: ngn(a.paidKobo), receiptNo: a.receiptNo, verifyUrl: a.verifyUrl },
  }),
};

/** Which reminder (if any) is due for an unpaid bill today. Each key is sent at most once. */
export function reminderFor(
  bill: { id: string; status: string; dueDate: Date },
  now: Date,
): { kind: 'REMINDER' | 'OVERDUE'; key: string } | null {
  if (bill.status === 'PAID') return null;
  const days = (bill.dueDate.getTime() - now.getTime()) / 86_400_000;
  if (days > 0 && days <= 14) return { kind: 'REMINDER', key: `REMINDER:${bill.id}` };
  if (days <= 0) {
    const monthsLate = (now.getUTCFullYear() - bill.dueDate.getUTCFullYear()) * 12 + now.getUTCMonth() - bill.dueDate.getUTCMonth();
    if (monthsLate > 6) return null; // stop nagging after six notices
    return { kind: 'OVERDUE', key: `OVERDUE:${bill.id}:${now.getUTCFullYear()}-${now.getUTCMonth() + 1}` };
  }
  return null;
}

// ---------- sending ----------
type Sent = { ok: true; id?: string } | { ok: false; error: string; retryable: boolean };

async function termiiPost(path: string, body: object): Promise<Sent> {
  try {
    const res = await fetch(`https://api.ng.termii.com/api/${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(15_000), body: JSON.stringify(body),
    });
    const j: any = await res.json().catch(() => ({}));
    if (res.ok && (j.message_id || /sent|success/i.test(j.message ?? ''))) return { ok: true, id: j.message_id };
    return { ok: false, error: j.message ?? res.statusText, retryable: res.status >= 500 || res.status === 429 };
  } catch (e: any) {
    return { ok: false, error: e?.message ?? 'network error', retryable: true };
  }
}

const termiiSms = (to: string, sms: string) => {
  const c = cfg();
  return termiiPost('sms/send', { to, from: c.sender, sms, type: 'plain', channel: c.channel, api_key: c.key });
};
const termiiWhatsapp = (to: string, spec: WhatsappSpec, vars: Record<string, string>) => {
  const c = cfg();
  return termiiPost('send/template', whatsappBody({ apiKey: c.key!, deviceId: c.waDeviceId!, to, spec, vars }));
};

export type SendResult = 'sent' | 'failed' | 'duplicate' | 'skipped';

/** Sends one message at most once per dedupeKey, over the first configured channel that works, and records it.
 *  Without TERMII_KEY nothing is sent or recorded. */
export async function sendOnce(a: {
  stateId: Types.ObjectId | string; titleId?: Types.ObjectId | string; billId?: Types.ObjectId | string;
  phone?: string | null; kind: Kind; message: Msg; dedupeKey: string;
}): Promise<SendResult> {
  const c = cfg();
  if (!c.key) return 'skipped';
  const to = a.phone ? toTermiiNumber(a.phone) : null;
  if (!to) return 'skipped';
  const spec = c.waTemplates[a.kind];
  // WhatsApp only when it is switched on AND a template exists for this kind of message
  const channels = c.channels.filter((ch) => ch === 'sms' || (c.waDeviceId && spec));
  if (!channels.length) return 'skipped';

  let row;
  try {
    row = await Notification.create({ stateId: a.stateId, titleId: a.titleId, billId: a.billId, phone: to, kind: a.kind, message: a.message.text, dedupeKey: a.dedupeKey });
  } catch (e: any) {
    if (e?.code === 11000) return 'duplicate';
    throw e;
  }

  const errors: string[] = [];
  let retryable = false;
  for (const ch of channels) {
    const r = ch === 'whatsapp' ? await termiiWhatsapp(to, spec!, a.message.vars) : await termiiSms(to, a.message.text);
    if (r.ok) {
      await Notification.updateOne({ _id: row._id }, { status: 'SENT', channel: ch, providerId: r.id, sentAt: new Date() });
      return 'sent';
    }
    errors.push(`${ch}: ${r.error}`);
    retryable = retryable || r.retryable;
  }
  // transient failures free the key so tomorrow's run retries; permanent ones (bad number, unapproved sender) do not
  await Notification.updateOne({ _id: row._id }, { status: 'FAILED', error: errors.join('; '), ...(retryable ? { $unset: { dedupeKey: 1 } } : {}) });
  return 'failed';
}

async function inBatches<T>(items: AsyncIterable<T>, size: number, fn: (x: T) => Promise<void>) {
  let batch: Promise<void>[] = [];
  for await (const it of items) {
    batch.push(fn(it));
    if (batch.length >= size) { await Promise.all(batch); batch = []; }
  }
  await Promise.all(batch);
}

const tally = () => ({ sent: 0, failed: 0, duplicate: 0, skipped: 0 });

/** After the January billing run: tell every owner with a phone number about their new bill. */
export async function notifyBillsGenerated(state: { _id: Types.ObjectId; code: string }, year: number) {
  const out = tally(); const c = cfg();
  const cursor = Bill.find({ stateId: state._id, year, status: 'UNPAID' }).populate('titleId', 'fileNo phone').cursor();
  await inBatches(cursor, 5, async (b: any) => {
    const t = b.titleId; if (!t?.phone) return;
    const r = await sendOnce({
      stateId: state._id, titleId: t._id, billId: b._id, phone: t.phone, kind: 'BILL_GENERATED', dedupeKey: `BILL_GENERATED:${b._id}`,
      message: messages.billGenerated({ fileNo: t.fileNo, year, amountKobo: b.baseAmountKobo, dueDate: b.dueDate, link: payLink(c.clientUrl, state.code, t.fileNo) }),
    });
    out[r]++;
  });
  return out;
}

/** Daily job: pre-due reminders (within 14 days) and monthly overdue notices. */
export async function runReminders(now = new Date()) {
  const out = tally(); const c = cfg();
  for (const state of await State.find({ isActive: true }).lean()) {
    const rate = (state.config as any)?.penaltyRatePercent ?? 10;
    const cursor = Bill.find({ stateId: state._id, status: { $ne: 'PAID' }, dueDate: { $lt: new Date(now.getTime() + 15 * 86_400_000) } })
      .populate('titleId', 'fileNo phone').cursor();
    await inBatches(cursor, 5, async (b: any) => {
      const t = b.titleId; if (!t?.phone) return;
      const plan = reminderFor({ id: String(b._id), status: b.status, dueDate: b.dueDate }, now);
      if (!plan) return;
      const link = payLink(c.clientUrl, state.code, t.fileNo);
      const message = plan.kind === 'REMINDER'
        ? messages.reminder({ fileNo: t.fileNo, amountKobo: b.baseAmountKobo, dueDate: b.dueDate, ratePercent: rate, link })
        : messages.overdue({ fileNo: t.fileNo, link, totalKobo: b.baseAmountKobo + calculatePenaltyKobo(b.baseAmountKobo, b.dueDate, rate, now) });
      out[await sendOnce({ stateId: state._id, titleId: t._id, billId: b._id, phone: t.phone, kind: plan.kind, message, dedupeKey: plan.key })]++;
    });
  }
  return out;
}

/** Called after a successful payment (background, never blocks the webhook). */
export async function notifyPaymentConfirmed(receiptNo: string) {
  const c = cfg();
  const receipt = await Receipt.findOne({ receiptNo }).lean();
  if (!receipt) return 'skipped' as SendResult;
  const [bill, payment] = await Promise.all([Bill.findById(receipt.billId).lean(), Payment.findById(receipt.paymentId).lean()]);
  const title = bill && (await Title.findById(bill.titleId).lean());
  if (!bill || !payment || !title?.phone) return 'skipped' as SendResult;
  return sendOnce({
    stateId: receipt.stateId, titleId: title._id, billId: bill._id, phone: title.phone, kind: 'PAYMENT_CONFIRMED', dedupeKey: `PAYMENT_CONFIRMED:${bill._id}`,
    message: messages.paymentConfirmed({ fileNo: title.fileNo, year: bill.year, paidKobo: payment.amountPaidKobo, receiptNo, verifyUrl: `${c.verifyBase}/${receiptNo}` }),
  });
}
