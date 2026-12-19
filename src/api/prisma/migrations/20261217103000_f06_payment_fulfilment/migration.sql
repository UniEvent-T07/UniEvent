-- F06: Payment confirmation, ticket issuance, BR-19 refund guards, anomaly & policy review evidence, and email dispatch logs.

ALTER TYPE "PaymentExceptionKind" ADD VALUE IF NOT EXISTS 'REPORTED_NO_IPN';

CREATE INDEX "payment_receipts_invoice_code_idx" ON "payment_receipts"("invoice_code");

ALTER TABLE "payment_exceptions"
    ADD COLUMN "reason" TEXT,
    ADD COLUMN "evidence" JSONB,
    ADD COLUMN "dedup_key" TEXT,
    ADD COLUMN "resolution_note" TEXT,
    ADD COLUMN "resolved_by_id" TEXT;

CREATE UNIQUE INDEX "payment_exceptions_dedup_key_key" ON "payment_exceptions"("dedup_key");

DROP INDEX IF EXISTS "external_refunds_payment_receipt_id_idx";

ALTER TABLE "external_refunds"
    ADD COLUMN "payment_exception_id" TEXT,
    ADD COLUMN "transfer_evidence_hash" TEXT,
    ADD CONSTRAINT "external_refunds_payment_exception_id_fkey"
        FOREIGN KEY ("payment_exception_id") REFERENCES "payment_exceptions"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "external_refunds_amount_positive_check"
        CHECK ("amount_vnd" > 0),
    ADD CONSTRAINT "external_refunds_fields_non_empty_check"
        CHECK (
            length(btrim("transfer_reference")) > 0
            AND length(btrim("reason")) > 0
            AND length(btrim("transfer_evidence")) > 0
            AND length(btrim("payer_notification_evidence")) > 0
        );

CREATE UNIQUE INDEX "external_refunds_payment_receipt_id_key" ON "external_refunds"("payment_receipt_id");
CREATE UNIQUE INDEX "external_refunds_payment_exception_id_key" ON "external_refunds"("payment_exception_id");
CREATE UNIQUE INDEX "external_refunds_transfer_evidence_hash_key" ON "external_refunds"("transfer_evidence_hash");

CREATE TABLE "payment_anomaly_evidences" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "dedup_key" TEXT NOT NULL,
    "provider_reference" TEXT,
    "invoice_code" TEXT,
    "reservation_id" TEXT,
    "existing_receipt_id" TEXT,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "reason" TEXT NOT NULL,
    "evidence" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_anomaly_evidences_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "payment_anomaly_evidences_existing_receipt_id_fkey"
        FOREIGN KEY ("existing_receipt_id") REFERENCES "payment_receipts"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "payment_anomaly_evidences_dedup_key_key" ON "payment_anomaly_evidences"("dedup_key");
CREATE INDEX "payment_anomaly_evidences_status_created_at_idx" ON "payment_anomaly_evidences"("status", "created_at");
CREATE INDEX "payment_anomaly_evidences_provider_reference_idx" ON "payment_anomaly_evidences"("provider_reference");
CREATE INDEX "payment_anomaly_evidences_invoice_code_idx" ON "payment_anomaly_evidences"("invoice_code");

CREATE TABLE "policy_review_records" (
    "id" TEXT NOT NULL,
    "payment_receipt_id" TEXT,
    "payment_exception_id" TEXT,
    "reservation_id" TEXT,
    "ticket_id" TEXT,
    "recorded_by_id" TEXT NOT NULL,
    "policy_status" TEXT NOT NULL DEFAULT 'PENDING',
    "reason_code" TEXT NOT NULL,
    "amount_vnd" INTEGER NOT NULL,
    "transfer_reference" TEXT NOT NULL,
    "refunded_at" TIMESTAMPTZ(3) NOT NULL,
    "reason" TEXT NOT NULL,
    "transfer_evidence" TEXT NOT NULL,
    "payer_notification_evidence" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "policy_review_records_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "policy_review_records_payment_receipt_id_fkey"
        FOREIGN KEY ("payment_receipt_id") REFERENCES "payment_receipts"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "policy_review_records_payment_exception_id_fkey"
        FOREIGN KEY ("payment_exception_id") REFERENCES "payment_exceptions"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "policy_review_records_reservation_id_fkey"
        FOREIGN KEY ("reservation_id") REFERENCES "reservations"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "policy_review_records_ticket_id_fkey"
        FOREIGN KEY ("ticket_id") REFERENCES "tickets"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "policy_review_records_policy_status_created_at_idx" ON "policy_review_records"("policy_status", "created_at");
CREATE INDEX "policy_review_records_payment_receipt_id_idx" ON "policy_review_records"("payment_receipt_id");
CREATE INDEX "policy_review_records_ticket_id_idx" ON "policy_review_records"("ticket_id");

CREATE TABLE "ticket_email_dispatches" (
    "id" TEXT NOT NULL,
    "ticket_id" TEXT NOT NULL,
    "recipient_email" TEXT NOT NULL,
    "triggered_by" TEXT NOT NULL,
    "actor_id" TEXT,
    "status" TEXT NOT NULL,
    "error_code" TEXT,
    "initiated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ticket_email_dispatches_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ticket_email_dispatches_ticket_id_fkey"
        FOREIGN KEY ("ticket_id") REFERENCES "tickets"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "ticket_email_dispatches_ticket_id_initiated_at_idx" ON "ticket_email_dispatches"("ticket_id", "initiated_at");
