# Payments and receipts

How money moves, and how a payment becomes a receipt.

## Payment providers
Each state chooses its provider (`states.paymentProvider`; super admin: Settings > Payment settings). Providers sit behind one interface
(`services/payments/`), and **every** payment, whatever the provider, becomes "paid" in one place (`paymentFinalizer.ts`): ask the provider,
check the amount, atomically claim PENDING to SUCCESS, mark the bill paid, issue the receipt. It is called by the webhooks *and* by the
status check the payment-complete page polls, so a missed or delayed webhook never leaves a payer waiting.
- **Paystack:** card/transfer, redirect checkout; settles to the state's subaccount with our fee kept as the transaction charge.
  Webhook: `POST /api/v1/webhooks/paystack` (signature-checked).
- **Remita (RRR):** government collections. We generate an RRR, then POST the payer to Remita's checkout. With the state's TSA account and bank
  code set, the payment is **split**: rent to the TSA, our convenience fee to `REMITA_FEE_ACCOUNT` (our line carries Remita's own charge, so the
  state receives the full rent). Notification: `POST /api/v1/webhooks/remita`. Remita does not sign it, so it is used only to decide *which*
  payment to re-check against Remita's status API; nothing in it is trusted.
  Settings: `REMITA_ENV` (`demo` or `live`), `REMITA_MERCHANT_ID`, `REMITA_SERVICE_TYPE_ID`, `REMITA_API_KEY`, `REMITA_FEE_ACCOUNT`, `REMITA_FEE_BANK_CODE`.
  **Built from Remita's published API as used by their public SDKs; run the full flow in Remita's demo environment (initiate, pay, status check,
  split settlement) before going live.** Amounts are sent in naira; confirm the split and fee-deduction behaviour with Remita for your merchant account.

## Receipts
When Paystack confirms a payment, the webhook marks the bill paid, creates the receipt record, answers Paystack immediately, and then
archives a PDF copy to Cloudinary in the background.
- `GET /api/v1/receipts/:receiptNo/pdf` (public) is the canonical download. It is **rendered from the database on every request**
  (one A4 page: state header, itemised rent / penalty / fee, payment reference, QR code), so it works without Cloudinary and does not
  depend on files surviving on Render's disk. The title holder's name is masked on the PDF.
- The QR encodes `VERIFY_BASE_URL/<receiptNo>` (e.g. `https://verify.frankiecodesolutions.org.ng/r/SLR-BN-2026-A1B2C3D4`); the verify page calls
  `GET /api/v1/receipts/verify/:receiptNo`, which also returns `pdfPath`.
- `GET /api/v1/payments/status/:reference` (public): the payment callback page polls this until `status` is `SUCCESS` and `receiptNo` appears.
- Cloudinary is an **archive copy** (`receipt.pdfUrl`). Set `CLOUDINARY_URL=cloudinary://<key>:<secret>@<cloud>`. Failure to archive is logged and
  never affects the payment. New Cloudinary accounts block public PDF delivery by default; this does not matter here because downloads
  are served by our endpoint, not Cloudinary.
- PDFs use built-in fonts, so amounts are written as `NGN 45,100.00` (the naira sign is not available) and unusual characters in names are simplified.
