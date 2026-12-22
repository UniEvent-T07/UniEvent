-- login_attempts and demo_runs already enable RLS in earlier migrations.
-- Unqualified names preserve isolated demo-schema migration replay.
-- No client policies are added. NestJS authorisation remains the application boundary.
BEGIN;
ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "role_assignments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "audit_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "organisations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "review_snapshots" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "review_rounds" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "review_decisions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ticket_types" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "reservations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "allocations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payment_receipts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payment_exceptions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "external_refunds" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payment_anomaly_evidences" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "policy_review_records" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tickets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ticket_email_dispatches" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "attendance_records" ENABLE ROW LEVEL SECURITY;
COMMIT;
