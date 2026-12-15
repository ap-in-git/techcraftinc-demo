-- 004_payment_processing_status.sql
-- Add PROCESSING to the payment state machine so the split reserve/pay flow can
-- claim a payment attempt atomically before charging (prevents concurrent
-- double-charge across multiple payment requests for the same booking).

ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_status_check;
ALTER TABLE payments ADD CONSTRAINT payments_status_check
  CHECK (status IN ('PENDING', 'PROCESSING', 'SUCCEEDED', 'FAILED', 'VOIDED', 'REFUNDED'));
