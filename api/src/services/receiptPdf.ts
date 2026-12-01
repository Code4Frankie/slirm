import { PDFDocument, PDFFont, rgb, StandardFonts } from 'pdf-lib';
import QRCode from 'qrcode';

export interface ReceiptPdfData {
  receiptNo: string;
  stateName: string;
  fileNo: string;
  ownerMasked: string;
  lga: string;
  landUse: string;
  year: number;
  rentKobo: number; // annual rent
  penaltyKobo: number;
  feeKobo: number; // convenience fee
  totalKobo: number; // what the payer was charged
  reference: string;
  paidAt: Date;
  issuedAt: Date;
  verifyUrl: string;
}

// pdf-lib's built-in fonts only encode Latin-1, so strip accents and replace anything else (e.g. the naira
// sign, some Yoruba/Igbo letters) rather than crash. Amounts are written as "NGN".
const safe = (s: string) =>
  s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');

export function formatNgn(kobo: number): string {
  const [i, d] = (kobo / 100).toFixed(2).split('.');
  return `NGN ${i.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${d}`;
}

const lagos = (d: Date) =>
  new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Africa/Lagos' }).format(d);

export const qrPng = (url: string) => QRCode.toBuffer(url, { type: 'png', errorCorrectionLevel: 'M', margin: 1, width: 360 });

const GREEN = rgb(0.043, 0.42, 0.302); // #0B6B4D
const INK = rgb(0.078, 0.125, 0.106);
const MUTED = rgb(0.353, 0.42, 0.388);
const RULE = rgb(0.827, 0.871, 0.851);

export async function renderReceiptPdf(d: ReceiptPdfData): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Receipt ${d.receiptNo}`);
  pdf.setProducer('SLIRMS');
  const page = pdf.addPage([595, 842]);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const W = 595, M = 50;

  const text = (s: string, x: number, y: number, size = 11, f: PDFFont = font, color = INK) =>
    page.drawText(safe(s), { x, y, size, font: f, color });
  const right = (s: string, xr: number, y: number, size = 11, f: PDFFont = font, color = INK) =>
    page.drawText(safe(s), { x: xr - f.widthOfTextAtSize(safe(s), size), y, size, font: f, color });

  // header band
  page.drawRectangle({ x: 0, y: 842 - 110, width: W, height: 110, color: GREEN });
  text(d.stateName, M, 842 - 52, 22, bold, rgb(1, 1, 1));
  text('Land rent receipt', M, 842 - 78, 13, font, rgb(1, 1, 1));
  right(d.receiptNo, W - M, 842 - 52, 13, bold, rgb(1, 1, 1));
  right(`Issued ${lagos(d.issuedAt)}`, W - M, 842 - 78, 10, font, rgb(1, 1, 1));

  // property details
  let y = 842 - 160;
  text('PROPERTY', M, y, 9, bold, MUTED); y -= 22;
  const detail = (label: string, value: string) => {
    text(label, M, y, 11, font, MUTED); text(value, M + 150, y, 11, bold); y -= 22;
  };
  detail('File number', d.fileNo);
  detail('Title holder', d.ownerMasked);
  detail('LGA', d.lga);
  detail('Land use', d.landUse);
  detail('Rent year', String(d.year));

  // amounts
  y -= 14;
  text('PAYMENT', M, y, 9, bold, MUTED); y -= 10;
  page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.75, color: RULE }); y -= 22;
  const amount = (label: string, kobo: number) => { text(label, M, y); right(formatNgn(kobo), W - M, y); y -= 22; };
  amount(`Ground rent ${d.year}`, d.rentKobo);
  if (d.penaltyKobo > 0) amount('Late payment penalty', d.penaltyKobo);
  if (d.feeKobo > 0) amount('Convenience fee', d.feeKobo);
  page.drawLine({ start: { x: M, y: y + 12 }, end: { x: W - M, y: y + 12 }, thickness: 0.75, color: RULE });
  y -= 8;
  text('Total paid', M, y, 14, bold); right(formatNgn(d.totalKobo), W - M, y, 14, bold, GREEN); y -= 34;
  text('Payment reference', M, y, 10, font, MUTED); text(d.reference, M + 150, y, 10); y -= 18;
  text('Paid on', M, y, 10, font, MUTED); text(lagos(d.paidAt), M + 150, y, 10);

  // QR + verification
  const qr = await pdf.embedPng(await qrPng(d.verifyUrl));
  const qy = 150;
  page.drawImage(qr, { x: M, y: qy, width: 130, height: 130 });
  text('Scan to verify this receipt', M + 150, qy + 100, 12, bold);
  text('Anyone can check that this receipt is genuine by scanning the', M + 150, qy + 78, 10, font, MUTED);
  text('code, or by visiting the address below.', M + 150, qy + 64, 10, font, MUTED);
  text(d.verifyUrl, M + 150, qy + 40, 9, font, GREEN);

  // footer
  page.drawLine({ start: { x: M, y: 90 }, end: { x: W - M, y: 90 }, thickness: 0.75, color: RULE });
  text('Issued electronically by SLIRMS. No signature is required.', M, 70, 9, font, MUTED);
  text('The title holder name is partly hidden to protect personal information.', M, 56, 9, font, MUTED);

  return Buffer.from(await pdf.save());
}
