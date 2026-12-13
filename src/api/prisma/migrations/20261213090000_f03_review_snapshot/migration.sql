-- Existing returned events may already contain private edits. Do not backfill.
CREATE TABLE "review_snapshots" (
    "event_id" TEXT NOT NULL PRIMARY KEY REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "event_start" TIMESTAMPTZ(3) NOT NULL,
    "event_end" TIMESTAMPTZ(3) NOT NULL,
    "location" TEXT NOT NULL,
    "capacity" INTEGER NOT NULL,
    "poster" TEXT NOT NULL
);
