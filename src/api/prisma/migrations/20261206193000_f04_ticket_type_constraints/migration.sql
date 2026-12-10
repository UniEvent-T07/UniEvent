BEGIN;

-- F04 (BR-12): Enforce positive quantity, positive per-account limit,
-- non-negative VND price, non-empty name, and ordered Sales Window at DB level.
ALTER TABLE "ticket_types"
    ADD CONSTRAINT "ticket_types_name_non_empty_check"
        CHECK (length(btrim("name")) > 0),
    ADD CONSTRAINT "ticket_types_price_vnd_non_negative_check"
        CHECK ("price_vnd" >= 0),
    ADD CONSTRAINT "ticket_types_quantity_positive_check"
        CHECK ("quantity" > 0),
    ADD CONSTRAINT "ticket_types_per_account_limit_positive_check"
        CHECK ("per_account_limit" > 0),
    ADD CONSTRAINT "ticket_types_sales_window_order_check"
        CHECK ("sales_start" < "sales_end");

COMMIT;
