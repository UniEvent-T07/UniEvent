BEGIN;

-- Only a paid confirmed or issued reservation has a confirming receipt.
ALTER TABLE "reservations"
    ADD CONSTRAINT "reservations_confirming_receipt_state_check"
    CHECK (
        "price_vnd" >= 0
        AND ("confirming_payment_receipt_id" IS NOT NULL)
            = ("price_vnd" > 0 AND "status" IN ('CONFIRMED', 'ISSUED'))
    );

-- A receipt-only exception covers transfers without a known reservation.
-- The existing single-column foreign keys cover the cases with one target.
ALTER TABLE "payment_exceptions"
    ADD CONSTRAINT "payment_exceptions_has_target_check"
        CHECK ("reservation_id" IS NOT NULL OR "payment_receipt_id" IS NOT NULL),
    ADD CONSTRAINT "payment_exceptions_receipt_reservation_fkey"
        FOREIGN KEY ("payment_receipt_id", "reservation_id")
        REFERENCES "payment_receipts"("id", "reservation_id")
        ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE TYPE "PaymentReconciliationStatus" AS ENUM ('AUTHENTICATED', 'MATCHED', 'UNMATCHED');

-- Existing receipts without explicit reconciliation evidence remain unclassified.
ALTER TABLE "payment_receipts"
    ADD COLUMN "reconciliation_status" "PaymentReconciliationStatus";

COMMIT;
