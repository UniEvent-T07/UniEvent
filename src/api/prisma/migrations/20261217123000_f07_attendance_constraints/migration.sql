BEGIN;

ALTER TABLE "attendance_records"
    ADD CONSTRAINT "attendance_records_checkout_requires_checkin_check"
        CHECK (
            "checked_out_at" IS NULL
            OR ("checked_in_at" IS NOT NULL AND "checked_out_at" >= "checked_in_at")
        );

COMMIT;
