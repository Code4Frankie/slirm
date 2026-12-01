import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { test } from 'node:test';
import jsQR from 'jsqr';
import { PDFDocument } from 'pdf-lib';
import { PNG } from 'pngjs';
import { formatNgn, qrPng, ReceiptPdfData, renderReceiptPdf } from './receiptPdf';
import { parseCloudinaryUrl, signCloudinary } from './storage';

const base: ReceiptPdfData = {
  receiptNo: 'SLR-BN-2026-A1B2C3D4', stateName: 'Benue State (Demo)', fileNo: 'BN/MK/0012/2004',
  ownerMasked: 'Terkimbi I***', lga: 'Makurdi', landUse: 'RESIDENTIAL', year: 2026,
  rentKobo: 2_500_000, penaltyKobo: 2_000_000, feeKobo: 10_000, totalKobo: 4_510_000,
  reference: 'SLIRMS-3f2a9c1e-7b1d-4c0e-9a55-0d1e2f3a4b5c',
  paidAt: new Date('2026-11-08T10:15:00Z'), issuedAt: new Date('2026-11-08T10:15:05Z'),
  verifyUrl: 'https://verify.example.org/r/SLR-BN-2026-A1B2C3D4',
};

test('naira formatting', () => {
  assert.equal(formatNgn(4_510_000), 'NGN 45,100.00');
  assert.equal(formatNgn(150), 'NGN 1.50');
  assert.equal(formatNgn(123_456_789_00), 'NGN 123,456,789.00');
});

test('the QR code decodes back to the verification address', async () => {
  const png = PNG.sync.read(await qrPng(base.verifyUrl));
  const out = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
  assert.equal(out?.data, base.verifyUrl);
});

test('PDF is a valid single page document', async () => {
  const buf = await renderReceiptPdf(base);
  assert.equal(buf.subarray(0, 5).toString(), '%PDF-');
  const doc = await PDFDocument.load(buf);
  assert.equal(doc.getPageCount(), 1);
  assert.ok(buf.length > 3_000);
});

test('names with accents, Yoruba/Igbo letters or symbols do not crash the renderer', async () => {
  for (const name of ['Ọlá Ẹbọ', 'Chukwuemeka Ñ***', 'Aisha ₦***', 'José Müller', '李 小龍']) {
    const buf = await renderReceiptPdf({ ...base, ownerMasked: name, fileNo: `BN/${name}` });
    assert.equal(buf.subarray(0, 5).toString(), '%PDF-', name);
  }
});

test('penalty and fee lines are omitted when zero', async () => {
  const a = await renderReceiptPdf(base);
  const b = await renderReceiptPdf({ ...base, penaltyKobo: 0, feeKobo: 0, totalKobo: 2_500_000 });
  assert.ok(b.length < a.length);
});

test('Cloudinary: URL parsing and request signing', () => {
  assert.deepEqual(parseCloudinaryUrl('cloudinary://123456:s3cr3t@my-cloud'), { apiKey: '123456', apiSecret: 's3cr3t', cloudName: 'my-cloud' });
  assert.equal(parseCloudinaryUrl(''), null);
  assert.equal(parseCloudinaryUrl('https://nope'), null);
  const sig = signCloudinary({ timestamp: 1700000000, public_id: 'a.pdf', folder: 'f', overwrite: 'true' }, 'secret');
  const expected = crypto.createHash('sha1').update('folder=f&overwrite=true&public_id=a.pdf&timestamp=1700000000secret').digest('hex');
  assert.equal(sig, expected); // params sorted by name, secret appended with no separator
});
