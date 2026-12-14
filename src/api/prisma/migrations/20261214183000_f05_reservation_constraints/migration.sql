BEGIN;

ALTER TABLE "reservations"
    ADD CONSTRAINT "reservations_request_code_non_empty_check"
        CHECK (length(btrim("request_code")) > 0),
    ADD CONSTRAINT "reservations_invoice_code_non_empty_check"
        CHECK ("invoice_code" IS NULL OR length(btrim("invoice_code")) > 0),
    ADD CONSTRAINT "reservations_free_no_invoice_check"
        CHECK ("price_vnd" > 0 OR ("invoice_code" IS NULL AND "expires_at" IS NULL)),
    ADD CONSTRAINT "reservations_expires_after_created_check"
        CHECK ("expires_at" IS NULL OR "expires_at" > "created_at");

COMMIT;
