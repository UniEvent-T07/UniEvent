BEGIN;

ALTER TABLE "events"
    ADD COLUMN "created_by_id" TEXT,
    ADD COLUMN "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ADD CONSTRAINT "events_capacity_positive_check" CHECK ("capacity" > 0),
    ADD CONSTRAINT "events_time_order_check" CHECK ("event_end" > "event_start");

CREATE INDEX "events_created_by_id_idx" ON "events"("created_by_id");

ALTER TABLE "events"
    ADD CONSTRAINT "events_created_by_id_fkey"
    FOREIGN KEY ("created_by_id") REFERENCES "users"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
