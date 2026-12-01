# Notifications (Termii)

SMS and WhatsApp messages to land owners.

`services/notifications.service.ts`. Messages: bill generated (after the Jan 1 run), reminder (within 14 days of the due date), overdue (once a
month, up to six), and payment confirmed (with the receipt link). Every send is recorded in `notifications`; a `dedupeKey` guarantees each message goes
out once even if a job is re-run. Transient failures free the key so the next daily run retries; permanent ones (bad number, unapproved sender ID) do not.
Without `TERMII_KEY` nothing is sent. Set `TERMII_SENDER_ID` (must be registered with Termii) and optionally `TERMII_CHANNEL=dnd`.
- **SMS** by default. **WhatsApp:** set `NOTIFY_CHANNELS=whatsapp,sms` to try WhatsApp first and fall back to SMS. WhatsApp business messages must be
  pre-approved *templates* created in the Termii dashboard, sent through Termii's template API. Set `TERMII_WHATSAPP_DEVICE_ID` and
  `TERMII_WHATSAPP_TEMPLATES`, one entry per message kind, where `keys` lists which variables fill the template's placeholders in order:
  ```json
  { "PAYMENT_CONFIRMED": { "id": "<template id>", "keys": ["fileNo", "year", "paid", "receiptNo", "verifyUrl"] },
    "OVERDUE":           { "id": "<template id>", "keys": ["fileNo", "total", "link"] } }
  ```
  Variables per kind: `BILL_GENERATED` fileNo, year, amount, dueDate, link; `REMINDER` fileNo, amount, dueDate, penaltyPercent, link;
  `OVERDUE` fileNo, total, link; `PAYMENT_CONFIRMED` fileNo, year, paid, receiptNo, verifyUrl. Add `dataKeys` if your template names its variables
  instead of using positions. A kind with no template configured simply uses SMS.
Jobs: `npm run job:bills` (also notifies) and `npm run job:reminders` (daily cron on Render, see `render.yaml`).
Owner phone numbers are personal data: confirm the lawful basis (NDPA) with each state.
