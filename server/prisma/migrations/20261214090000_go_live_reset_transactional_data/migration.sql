-- ONE-OFF GO-LIVE CLEAN-UP (data only, no schema change).
--
-- Clears everything that was created while testing the POS so the system starts clean for real use, and keeps
-- the master data the business set up by hand:
--   KEPT   users (accounts), menu_items, menu_item_sizes, recipe_items, ingredients
--   CLEARED orders, order_items (all test sales, payments and voids), inventory_batches and stock_transactions
--           (test stock: real opening stock is received at /liff/stock), attendance_logs, shifts (demo schedule),
--           audit_logs (test trail)
-- Order numbers restart at CB-1001 (the next number is MAX + 1 and the table is empty).
--
-- This runs once per database, automatically, when the app is deployed (pre-deploy `prisma migrate deploy`).
-- It is destructive and cannot be undone: only merge it into `main` when the data really should go.
-- Child rows first, so the RESTRICT foreign keys are satisfied.

DELETE FROM "stock_transactions";
DELETE FROM "order_items";
DELETE FROM "orders";
DELETE FROM "inventory_batches";
DELETE FROM "attendance_logs";
DELETE FROM "shifts";
DELETE FROM "audit_logs";
