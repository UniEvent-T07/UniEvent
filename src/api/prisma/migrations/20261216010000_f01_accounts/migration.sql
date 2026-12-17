ALTER TABLE "users" ADD COLUMN "supabase_id" UUID,
    ADD COLUMN "demo_slot" INTEGER,
    ADD CONSTRAINT "demo_identity" CHECK ("demo_slot" IS NULL OR
      ("demo_slot" BETWEEN 1 AND 6 AND "supabase_id" IS NOT NULL
       AND lower("email") !~ '@(student[.])?hcmus[.]edu[.]vn$'));
CREATE UNIQUE INDEX "users_supabase_id_key" ON "users"("supabase_id");
CREATE UNIQUE INDEX "users_demo_slot_key" ON "users"("demo_slot");

CREATE TABLE "login_attempts" (
    "key" TEXT PRIMARY KEY,
    "attempts" INTEGER NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL
);
CREATE INDEX "login_attempts_expires_at_idx" ON "login_attempts"("expires_at");

ALTER TABLE "login_attempts" ENABLE ROW LEVEL SECURITY;
