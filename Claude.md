# AGENTS.md — Cowabunga Bangkok Service (Demo)

> **References:** `Function.md` lists everything the system can do today (read it first to know what exists). Read `docs/URS.md` for business flows, `DESIGN_AGENT.md` (or `docs/DESIGN_AGENT.md`) for visual tokens, and `server/prisma/schema.prisma` for the 12-table database schema before implementing any feature. Keep this Demo strictly within scope.

## 0. Current Project Status (Handoff State)

*Last updated: 2026-12-14. Everything described below is merged to `main` and pushed (Railway auto-deploys); working tree clean, only the `main` branch exists.*

* **Phases 1–3 are BUILT and DEPLOYED (demo-grade).** GitHub repo: `SecludedSoul/Cowabanga_Service_Demo` (branch `main`). Railway auto-deploys on every push to `main` (Git Deploy). Railway project = 1 web service (Express serves `client/dist`) + 1 **new, separate** Postgres (not the original demo DB). The production DB is migrated automatically on deploy. On 2026-12-12 its **menu and ingredient catalogue was replaced once** with the local catalogue via `server/prisma/catalog-sync.ts replace` (26 menu items, 15 ingredients with kinds, 39 size rows; 7 users, 0 orders at that time; users, orders, stock batches, shifts and audit logs untouched). The 6 new ingredients have no stock until received at `/liff/stock`. Deploy settings and the checklist are in `DEPLOY.md`.
* **Prisma v6 (DONE & LOCKED):** `prisma@6.19.3` (now in `server/` **dependencies**, so the pre-deploy migrate works in production) and `@prisma/client@6`. 12 tables, ten migrations (`20261214160000_add_delivery_platform` adds nullable `orders.delivery_platform`; `20261214140000_add_staff_line_invite` adds `users.line_linked_at`, `users.invite_token_hash` (unique), `users.invite_expires_at` and `AuditAction` STAFF_UPDATE, additive, nullable; `20261214120000_add_order_reject_flow` adds the Reject flow: `OrderStatus` REJECT_PENDING / REJECTED, `AuditAction` REJECT_ORDER / REJECT_CONFIRM / REJECT_RETURN, `StockTxType` ORDER_RESTORE and nine nullable `orders.reject_*` columns, additive, needs PostgreSQL 12+ for `ADD VALUE` in a migration; `20261214090000_go_live_reset_transactional_data` is data-only, see "Go-live reset migration"; `20261214100000_add_needs_kitchen` adds `menu_items.needs_kitchen` and `order_items.needs_kitchen`, both `NOT NULL DEFAULT true`, so nothing changes until an item is switched off): `20261211204318_init`, `20261212053239_add_pizza_sizes_half_half` (adds `menu_item_sizes`, `menu_items.is_half_half`, `order_items.size/half_a/half_b`) `20261212055725_add_delivery_payment_method` (`PaymentMethod` gains `DELIVERY`) and `20261212071414_add_ingredient_type_and_optional_expiry` (`ingredients.type`, `inventory_batches.expires_at` nullable). The first two new migrations are deployed; the last two (`add_order_item_addons` adds `order_items.parent_item_id`) were merged to `main` on 2026-12-12 and apply on the next Railway deploy. All are additive.
* **CRITICAL CONSTRAINTS FOR AGENT:**
  * **DO NOT** upgrade `prisma` or `@prisma/client` to v7. (`npm audit` reports 4 high advisories in Prisma's CLI chain; the only fix is v7. Accepted for the demo.)
  * **DO NOT** create `prisma.config.ts` (keep env loading via `.env` and seed via `package.json`).
  * **DO NOT** alter `server/prisma/schema.prisma` unless explicitly requested by the user. (The user explicitly approved the pizza sizes / Half & Half change on 2026-12-12.)
  * **DO NOT** deploy, push, or write to a production database without the user's explicit go-ahead. Never print or commit secrets (`.gitignore` blocks `.env`, `.env.*`, `*.pem`, `*.key`; `.env.example` is the only env file in git).
* **Local dev uses Docker Postgres, never production:** container `cowabunga-pg` (`postgres:16`, `127.0.0.1:5432`, volume `cowabunga-pgdata`), with `server/.env` and the root `.env` pointing at it (git-ignored; `LIFF_MOCK=true`, `VITE_LIFF_MOCK=true`). Start it with `docker start cowabunga-pg`, then `cd server && npx prisma migrate deploy && npx prisma db seed`, then `npm run dev` from the repo root. Local data (orders, test rows, edits made in `/menu-stock`) never travels with a deploy; see "Catalogue sync" below. Orders can only be voided, never deleted (by design).
* **Seeded accounts:** `owner`, `manager`, `admin`, `cashier1` — password `cowabunga123`, PIN `1234` (change before sharing the link publicly). Staff use LIFF Mock (`U_DEMO_HEADSHIFT_001` Beam S. = HeadShift, `U_DEMO_LINECOOK_002` Top P. = Line Cook). Real staff are added in Admin > Staff & LINE (the demo accounts can be deactivated there once real ones exist).
* **Production env (Railway Variables on the web service):** `DATABASE_URL=${{Postgres.DATABASE_URL}}`, `JWT_SECRET` (32+ chars; server refuses to start otherwise), `NODE_ENV=production`, `APP_URL`, `LIFF_MOCK`, `VITE_LIFF_MOCK` (both `true` = demo Mock; **`VITE_LIFF_MOCK` is read at build time**, redeploy after changing). Railway Build `npm run build`, Pre-deploy `npm run migrate:deploy` (= `cd server && npx prisma migrate deploy`; do NOT use bare `npx prisma` at repo root, it would fetch v7), Start `npm run start`, Healthcheck `/api/health`.
* **Seeding a fresh DB:** `cd server`, set `$env:DATABASE_URL` to the target DB's **public** URL (internal Railway URL is unreachable locally), then `npx prisma db seed` (idempotent; also repairs/fills the current week's shifts).
* **Next Immediate Milestone (TODO):** user acceptance of the live demo, then the roadmap in "Roadmap / next steps" below. Immediate data leftovers on production: receive stock for the new ingredients, add pizza recipes, fix drink recipes that point at the wrong bottle (Coke Zero / Fanta Grape deduct the water bottle, Coke / Fanta Orange the Yuzu bottle), set the Half & Half price, change the Postgres password (the public URL was shared in chat), change the seeded passwords. **Production checks after the 2026-12-14 deploys:** the Railway log should show `Applying migration` for `20261214100000_add_needs_kitchen`, `20261214120000_add_order_reject_flow`, `20261214140000_add_staff_line_invite` and `20261214160000_add_delivery_platform` (the Reject migration needs PostgreSQL 12+); untick "Send to kitchen" for water and cans in `/menu-stock`; refresh open POS / kitchen tabs once after each deploy; an order keyed in by mistake is voided on `/dashboard` (Today's orders, Manager/Owner, choose whether the stock returns; a paid order must be refunded by hand).

### Admin split: back office vs Menu & Stock (branch `feature/split-admin-menu-stock`, client only, no API or schema change)
* **`/admin` = "Admin back office"** (ADMIN and OWNER only): accounts and LINE (tab **Staff & LINE**); the place for technical / account settings to come. **`/menu-stock` = "Menu & Stock"** (ADMIN and OWNER, same roles as before the split): tabs Menu & Recipes (BOM), Ingredients & Shelf-Life, Emergency Stock Adjust (files in `client/src/views/menustock/`). Sidebar: Dashboard, Schedule, Menu & Stock, Admin, POS Launch (each only for roles allowed by the route). Both layers enforce it: the router guard and `/api/admin/*` (`requireRole(['ADMIN','OWNER'])`; MANAGER and CASHIER get 403, checked in a browser on 2026-12-15). The API paths did not move, so nothing else changed. Wherever older notes below say "in `/admin`" for menus, ingredients, sizes or stock adjust, read `/menu-stock`. **POS navigation rail:** on `/pos`, MANAGER and OWNER get a slim 84 px icon rail on the left (`components/NavRail.vue`, hidden on phone widths and not drawn for a CASHIER, who can open only the POS) so they can switch pages without Back; it and the desktop sidebar share one list and the same role filter in `lib/nav.ts` (add a page there once). Checked in a browser at 1024x768 and 1180x820: no sideways scroll, cart column unchanged. If Managers should edit menus or stock later, that needs a deliberate role change on the route AND the API.

### Pizza sizes & Half & Half (added 2026-12-12, deployed)
* **Sizes:** `SMALL` / `MEDIUM` / `SLICE` (UI: Small tray / Medium tray / Slice) live in `menu_item_sizes` (price + `portionFactor` per menu item). A menu item with no active size row sells at `menu_items.price` (drinks, add-ons, or pizzas not configured yet), so deploying the migration changes nothing until sizes are set in `/menu-stock`. Saving sizes syncs `menu_items.price` to the Medium (else cheapest) price.
* **Stock:** ONE recipe per pizza, scaled by the size's `portionFactor` (Medium 1, Small 0.6, Slice 0.125 are the seeded placeholders). `deductStockFifo` sums fractional needs per ingredient across the whole order and rounds to 2 dp once (8 slices = exactly 1 dough ball).
* **Half & Half:** a normal menu item (`is_half_half`) priced per size (Small/Medium only, no Slice) like any other item, seeded at the highest pizza price. It has no recipe; the order line stores the two flavours (`half_a/half_b_menu_item_id`) and each flavour's recipe is deducted at 0.5 x portion. The POS options window (`PizzaOptionsModal.vue`) picks size and the two flavours. The server prices and validates everything; the client only sends ids, size, and flavour ids.
* **Reporting:** Top pizzas credits half a pizza (and half the revenue) to each flavour of a Half & Half and counts a slice by its portion factor. Menu delete is blocked if the item ever appeared in an order, including as a Half & Half flavour.
* **Delivery:** a fourth payment category (`PaymentMethod.DELIVERY`, shown as a pill next to Cash/PromptPay/Card in the POS cart and the active-orders drawer, and as a fourth series in the Dashboard payment mix). It is only a label for delivery-platform orders taken at the counter: there is no LINE MAN / delivery-API integration (out of scope).
* **Delivery platform (sub-data of Delivery; branch `feature/delivery-platform`, migration `20261214160000_add_delivery_platform`, user approved the schema change):** `orders.delivery_platform` (nullable TEXT, deliberately not an enum so a new platform needs no migration). Platforms: `GRAB`, `LINEMAN`, `SHOPEEFOOD` (labels Grab / LINE MAN / ShopeeFood). **To add a platform:** one line in `server/src/lib/deliveryPlatforms.ts` and one in `client/src/lib/deliveryPlatforms.ts` (same code; never rename a code, labels only). Rules (`platformForPayment`): a DELIVERY payment must name a platform (400 "Choose the delivery platform…" otherwise, also when a pay-later order is settled as Delivery via `POST /orders/:id/pay`); any other method stores NULL (a platform sent with Cash is dropped; settling a Delivery pay-later order in Cash clears it). Older Delivery orders have NULL and show as plain Delivery / "Not recorded". POS: choosing Delivery in the cart or on an unpaid order in the drawer shows three platform buttons; Send / Mark paid stays disabled until one is picked; tickets read "Delivery · Grab". Dashboard: the payment table lists the platforms (orders + THB) under the Delivery row (`deliveryBreakdown`); the bar chart is unchanged. CSV: new last column "Delivery platform". Platform-specific fees/commission are not modelled.
* **Dialog sizing:** the Half & Half window has a fixed height and each flavour column scrolls on its own; the POS page never scrolls on iPad-sized screens (`md:h-dvh md:overflow-hidden`: dvh follows the visible height even with the browser toolbar, the menu column scrolls on its own and the cart keeps its pay button in view; the cart column scrolls only if the screen is very short) and the POS cart scrolls only its item list; form dialogs and the sticky Admin recipe panel are capped to the viewport and scroll inside. **Every dialog and the POS drawer locks the page behind it** (`lib/scrollLock.ts`: counted `useScrollLock()` / `useScrollLockWhile()` making the body `position: fixed`, plus `touch-none` on the backdrop), because iPad Safari/Chrome otherwise lets a finger drag on the overlay scroll the page underneath. New dialogs must call it.
### Stock item kinds
* Every stock item (table `ingredients`) has a `type`: **RAW** (bought: flour, cheese, basil, canned tomato), **PREP** (made in-house from RAW: dough, sauces, dips), **RESALE** (bought and sold as-is: water, soda; recipe 1:1 with a drink menu item) and **SUPPLY** (consumables: sponges, bin bags, pizza boxes). Existing rows default to RAW; classify them in `/menu-stock` -> Ingredients (kind dropdown + filter tabs, also the filter chips in `/liff/stock`).
* **SUPPLY rules:** no expiry (`inventory_batches.expires_at` is NULL, FIFO drains NULLs last), skipped by expiry alerts and the Expiring list, low-stock alerts still apply, cannot be used in a menu recipe (API enforces it, and refuses to turn an item that is in a recipe into a SUPPLY). Everything else must have an expiry date on stock-in.
* **Planned next steps (this is what the split prepares):** (1) PREP production batches: a PREP recipe (RAW inputs per batch + yield), a "make batch" action that FIFO-deducts the inputs and creates a PREP batch with its own short expiry, so flour/cheese usage is tracked through dough and sauce; today PREP items are simply received like any other stock. (2) Packaging auto-deduct per order: needs per-size rules (a Small box is not 0.6 of a Medium box), unlike the recipe `portionFactor`, so SUPPLY stays manual until then.

### Pizza add-ons
* Add-ons are menu items of category `ADD_ON` (price + optional recipe, set in `/menu-stock` like any item) but are **no longer sold from the POS grid**. They are ticked in the pizza options window (`PizzaOptionsModal.vue`): normal pizza = size + add-ons on one screen; Half & Half = step 1 size and the two flavours, step 2 add-ons. Nothing ticked = no add-on. A pizza with a single size and no add-ons configured still adds in one tap.
* **Data:** migration `add_order_item_addons` adds `order_items.parent_item_id` (self FK, Restrict). Each ticked add-on is stored as its own `order_items` row (price/name snapshot, quantity = pizza quantity) pointing at its pizza row, so totals, void, CSV and stock all keep working. The cart merges lines only when pizza, size, flavours AND the add-on set match.
* **Pricing/stock (server is the authority):** add-on price x pizza quantity is added to the total; each add-on's own recipe is deducted once per pizza and is NOT scaled by the size's `portionFactor`. Add-ons are only accepted on `SIGNATURE_PIZZA` lines, active `ADD_ON` items only, no duplicates per pizza (else 400).
* **Display:** POS cart, active-orders drawer and the kitchen `/liff/orders` card show each add-on as a `+ name` note under its pizza (`groupOrderItems` in `lib/orderItems.ts`). Dashboard Top pizzas already ignores non-pizza rows.

### Catalogue sync to another database (`server/prisma/catalog-sync.ts`)
* Local data never travels with a deploy: migrations carry the schema only, and the seed is not run on Railway (and never overwrites existing rows). To bring the local catalogue to production use the script instead; `prisma/catalog.json` is the exported snapshot (names, kinds, sizes, add-ons, no secrets or orders).
* `tsx prisma/catalog-sync.ts export` rewrites the snapshot from `DATABASE_URL`; `... sync` is a **dry run** that prints what would change; `... sync --apply` writes in one transaction. Run it against production only with the user's go-ahead, with `DATABASE_URL` set to the Railway **public** URL for that one command.
* `sync` is additive (below). `replace [--apply]` is the ONE-OFF overwrite used on 2026-12-12: it makes menus and ingredients equal to the snapshot (every field, sizes, recipes), deletes target rows the snapshot lacks when no order/stock history references them and otherwise sets them inactive; users, orders, order lines, batches, stock transactions, shifts and audit logs are never touched.
* `sync` syncs by name and is additive: ingredient kind (existing ingredients only), size rows for pizzas that have none (the Medium price is the target's current menu price, so prices are kept), and missing Half & Half / Add-on items with recipes. It never changes existing prices, sizes, add-ons, stock, orders or users, and reports everything it skipped (e.g. pizzas whose name is not in the target). Re-running is a no-op.

### New-order alerts (kitchen screen)
* `/liff/orders` has a "New-order alerts" switch (`lib/orderAlerts.ts`). On, each `order.created` SSE event (and any NEW order found after an SSE reconnect) plays a two-note chime, vibrates, shows a banner, flashes the tab title when hidden, and shows a browser Notification when the page is hidden and permission is granted. The screen wake lock keeps a tablet awake. The cashier POS does not alert (the orders store only announces when the kitchen view passes a handler).
* **Live feed reconnect (`stores/orders.ts`):** a browser EventSource does NOT retry after an HTTP error answer, only after a dropped connection. During a server restart or Railway deploy the proxy answers 502, which closed the stream for good, so open POS/kitchen tabs stopped receiving orders until refreshed (found 2026-12-14 when a Reject did not appear on the POS). The store now reopens the stream itself (2 s, 4 s, 8 s, then every 15 s), reopens it when the page becomes visible again or the browser goes online (tablet sleep leaves dead connections), and every reopen reloads the order list. The connected dot in the header shows the state.
* **Limits (browser rules, not bugs):** sound needs a tap first (a stored "on" re-arms on the first tap after a reload, the card then says "Tap to unlock sound"); the page must stay open and the phone unlocked; iOS Safari and LINE's in-app browser have no Notification API (chime + banner still work). Alerts with the app closed or the screen locked need Web Push (service worker + VAPID keys + server sender): not built.

### Kitchen switch (`needs_kitchen`, step 1 of the LINE notify plan; branch `feature/needs-kitchen`)
* `menu_items.needs_kitchen` (Admin: a "Send to kitchen" tick box in the right-hand panel of the selected item, saves on tick and is not part of the Edit dialog; a newly created Drink starts off; the list also shows "Counter only"). `order_items.needs_kitchen` is a snapshot taken at order time (add-ons copy their pizza's value), so later switch changes never rewrite history. `OrderDto.needsKitchen` = any line needs the kitchen.
* `createOrder`: if no line needs the kitchen the order is created as `READY` (not `NEW`), still deducts stock and still emits `order.created` for the POS; it never triggers the kitchen alert (alerts only fire for `NEW`). The kitchen view hides such orders and, in mixed orders, lists only kitchen lines, with a Queue number (oldest first, ready = none) and the arrival time. Accept on such an order is naturally refused (409, it is not NEW).
* Existing menu items default to ON, i.e. nothing changes after the deploy: switch drinks (water, cans) off in `/menu-stock`. `catalog-sync.ts` exports/replaces the flag too (a snapshot without it leaves the target value alone). Not built yet: the LINE push, account linking, multi-duty shifts (see `docs/LINE-NOTIFY-PLAN.md`).

### Kitchen LINE message (step A of `docs/LINE-NOTIFY-PLAN.md`; messages are in English like the rest of the system)
* **⏸ PAUSED on purpose since 2026-12-15 (owner decision; do not delete, do not "fix" it back on).** `notifyKitchenOfOrder` returns at once unless `LINE_KITCHEN_PUSH=true` (`env.lineKitchenPush`, default off, restart only). Why: the free LINE plan allows only 300 push messages a month, a busy day would need a paid plan. The owner will rework it together with the LINE Official Account marketing / customer ordering project. What is NOT paused: staff screens sign in through LINE LIFF, the invite-link account linking and Admin "Staff & LINE", and the HeadShift clock-in approval message (separate, low volume, uses the same token if one is set). So LINE step C is now only: a LINE Login channel + LIFF app (Endpoint URL = site root), `VITE_LINE_LIFF_ID`, mock flags off; no Messaging API channel is needed unless the clock-in approval message or this switch is wanted. The text below describes how it works when the switch is on.
* `services/kitchenNotify.ts` `notifyKitchenOfOrder(order)` is called from `createOrder` after the order is saved and broadcast. It does nothing for an order with no kitchen items. **Recipients:** staff with an attendance log today on a `LINE_COOK` shift who have clocked in and not out (status not REJECTED, active, `line_user_id` set); if there are none, today's HeadShift (the message then adds "No kitchen staff are clocked in"). **Text:** `New order CB-1012` + the kitchen lines (add-ons as `+ name`, max 6 lines, drinks in the same bill left out) + `Open: <link>`. **Merging:** the first order is sent at once; orders arriving within `LINE_BATCH_SECONDS` (default 60) are merged into one `N new orders: ...` message when the window ends, and a steady stream is capped at one message per window. The queue is in memory (a restart in those seconds loses the merged message, never the orders).
* **Never fails an order:** errors are logged and swallowed; `pushText` returns false on an HTTP/network error (no retry). Without `LINE_CHANNEL_ACCESS_TOKEN` the text is printed to the server console as `[LINE text → <id>]`, so demo mode can be checked in the log.
* **LIFF deep links land on the site root:** `https://liff.line.me/<id>/liff/orders` opens the LIFF Endpoint URL (the site root) with the wanted page in the `liff.state` query. The router guard (`client/src/router/index.ts`) sends the person straight to that in-app path (found while preparing step C: before this, such a link would have ended on the login page; addresses on other sites or starting with `//` are ignored). Checked in headless Chrome, not yet with real LINE.
* **Links:** `appLink(path)` in `services/line.ts` gives `https://liff.line.me/<VITE_LINE_LIFF_ID>/liff/orders` when a LIFF id is set (opens inside LINE and signs the staff member in), else `APP_URL/liff/orders`. This only works if the LIFF app's Endpoint URL is the site root (LINE appends the path): verify with a real phone in step C. The HeadShift clock-in approval Flex uses the same helper.
* **Not built (later steps):** real LINE credentials (step C), a message when the cashier sends a rejected order back, per-user mute.

### LINE account linking + Admin "Staff & LINE" (step B of the plan; migration `20261214140000_add_staff_line_invite`, user approved the schema change)
* **Schema:** `users.line_linked_at`, `users.invite_token_hash` (unique), `users.invite_expires_at`; `AuditAction.STAFF_UPDATE`. Only the SHA-256 of an invite token is stored (`lib/invite.ts`); the raw token exists only in the link shown once to the admin.
* **Admin API** (`routes/adminStaff.ts`, mounted at `/api/admin/staff`, behind ADMIN/OWNER): `GET /`, `POST /` (create), `PATCH /:id`, `POST /:id/invite` (24 h, replaces an earlier invite, refused for inactive or already-linked accounts), `POST /:id/unlink` (unlinks or cancels an open invite). OWNER/ADMIN accounts are never editable here; ADMIN manages STAFF and CASHIER only, MANAGER only by OWNER; nobody can deactivate themselves or change their own role; no hard delete; STAFF get no username/password; CASHIER/MANAGER need username + password (8+), PIN optional; username immutable once set. Every change is audited as `STAFF_UPDATE` with a plain reason (no tokens, no hashes) and shows in the dashboard feed.
* **Linking** (`routes/auth.ts`): `POST /api/auth/liff/link/check {token}` (whose invite is it) and `POST /api/auth/liff/link {token, idToken}` verify the LINE ID token (`verifyLineIdToken` in `services/line.ts`, shared with `/auth/liff`), refuse a LINE account already linked to someone else (409), and use the token once (cleared in the same `updateMany` that checks it). Both share the login throttle (10 failures / 15 min per IP). `mockLineUserId` instead of `idToken` works only with `LIFF_MOCK=true` (404 otherwise). The linked person is signed in at once; `/auth/liff` now says "not linked… ask your manager for an invite link" for an unknown LINE account.
* **Client:** `/liff/link?token=…` (`LiffLinkView.vue`, public route, skips the automatic LIFF sign-in in the router guard) shows "This invite is for <name>" and a button (explicit tap, never automatic); `authStore.linkLine`. Admin tab `StaffTab.vue` + `StaffModal.vue`.
* **Open / not verified:** nothing here was run against real LINE (needs step C credentials): the LINE ID-token check is unit-tested with a stubbed LINE, and the whole flow was tested with the mock id. The `liff.line.me/<id>/liff/link?token=…` deep link must be tried on a real phone (the LIFF Endpoint URL must be the site root). A session of an unlinked or deactivated person: deactivation cuts it at once, unlinking does not end an open 12 h session.

### Dashboard history and CSV export (branch `feature/dashboard-date-history`, no schema change)
* **`GET /api/dashboard/summary?date=YYYY-MM-DD`** (OWNER/MANAGER): no date = today (live, polled every 15 s); a past Bangkok day = read-only history of that day: sales (by `paidAt`), orders, payment mix, delivery split, top pizzas, staff on that day's shifts, the audit entries logged that day (up to 60), "vs the <weekday> before". **Stock and expiry alerts are only for today** (they describe stock right now, so a past day returns none); the "Today's orders" Void list is also today only. A future or impossible date gives 400.
* **CSV:** `GET /daily.csv?date=` (one day; the date is now evaluated per request: before, the default was fixed when the server started, so a server running past midnight exported the old day) and the new `GET /range.csv?from=&to=` (inclusive, max 366 days, extra first column Date; filename `orders_<from>_to_<to>.csv`). Both list orders by **created** date, all statuses (VOID / REJECTED rows included, with the Status column), UTF-8 with BOM for Excel. The dashboard KPIs count sales by **paid** date, so a Pay Later order paid the next day appears in the CSV of the day it was made but in the sales of the day it was paid.
* **Dashboard UI:** day picker with previous / next arrows and a Today button, "Export this day (CSV)", and "Export a date range" (From / To). Checked in a browser against the local data and against direct database counts.
* **Not built:** voiding an order of an earlier day (Void stays on today's list only), a week/month summary view, other file formats.

### Void order with optional stock return (branch `feature/void-order`, no schema change; button on the Owner dashboard)
* **Why:** an order keyed in by mistake and already finished could not be cancelled from the app (Void existed only as an API route, without a button, and did not give stock back). Found 2026-12-14 when an extra Delivery item was rung up in production.
* **Server:** `POST /api/orders/:id/void { reason (3-300 chars), returnStock: boolean }`, MANAGER/OWNER only. `returnStock` is **required on purpose** (no default): `true` calls `restoreOrderStock` inside the same transaction (same batches, `ORDER_RESTORE` rows, idempotent), `false` leaves the stock used (food already made). The `VOID_ORDER` audit entry carries `stockReturned` and `stockRowsRestored`; the dashboard feed says "stock returned / not returned". Still refused for orders in the reject flow (REJECT_PENDING / REJECTED, they have their own confirm/return) and for an already voided order (409). Sales, order counts and top pizzas already exclude `paymentStatus = VOID`.
* **Client:** the Void button lives on the **dashboard** (`/dashboard`, OWNER/MANAGER only), not on the POS (user decision 2026-12-14: "put Void on the Owner page"). Section "Today's orders" at the bottom of `DashboardView.vue` uses `TodayOrders.vue`, which loads `GET /orders?scope=today` (all statuses, newest first, reloads on every 15 s dashboard refresh) and shows **Void order** on each normal order; after a void the dashboard totals reload at once; `VoidOrderModal.vue` = reason + "Return the ingredients to stock" tick box (default ticked) + warning that a paid order must be refunded by hand + "are you sure" step. A voided order disappears from the kitchen and Active lists through the normal `order.updated` event.
* **Not built:** refunds / cash drawer record, voiding a single line, a Void button on the POS or kitchen screens (deliberately only on the dashboard), voiding orders of earlier days (the list shows only today's orders; use the API), a date picker for it.

### New-version banner and iPad cart layout (branch `fix/pos-ipad-delivery-and-auto-update`, no schema change)
* **Why:** after the Delivery platform deploy, an iPad showed no platform buttons while a Mac did. A headless Chrome check at iPad sizes (1024x650 to 1180x820, 820x1180) showed the buttons render there, so the most likely cause is the iPad tab (or home-screen app) still running the JavaScript it loaded before the deploy: a tablet left on the POS never reloads by itself. Not proven on the real iPad.
* **Auto-update notice:** every build gets an id (`BUILD_ID` in `client/vite.config.ts`, `__APP_VERSION__`, also written to `dist/version.json`). `lib/appUpdate.ts` (mounted in `App.vue`) fetches `/version.json` (served `no-store`; `index.html` is now `no-cache`) at start, every 60 s, and whenever the tab becomes visible or the network returns; if the id differs it shows a yellow banner "A new version is ready. Update now". It never reloads by itself, so a half-made order is never lost. Off in `npm run dev`. After a deploy, open screens show the banner within a minute (screens running a version older than this feature still need one manual reload, once).
* **POS cart layout:** the cart column is now a scrolling region (lines, total, payment status/method, Delivery platform buttons) with the result message and the **Send Order to Kitchen** button pinned underneath, so on a short iPad screen (Safari toolbars) the button never scrolls out of view. Delivery platform buttons are 44 px, outlined amber until one is picked, with a one-line hint; tapping Delivery scrolls them into view. Below the `md` breakpoint (under 768 px wide, e.g. iPad mini portrait) the old single-column page layout still applies and the cart is under the menu.

### Reject order (kitchen cannot make an order; branch `feature/reject-order`)
* **Flow:** kitchen (`/liff/orders`) taps **Reject order** on a NEW/PREPARING ticket -> ticks reasons (checklist, "Other" needs a note) -> is asked "Are you sure?" -> the order becomes `REJECT_PENDING` (red ticket, no actions). The cashier (POS) sees a red bar + toast ("Review") and the order in Active orders, opens the review window and either **confirms** (picks what happened with the customer: cancelled / changed order / refunded / nothing paid / other; a final `confirm()`) -> `REJECTED`, or **sends it back** -> returns to NEW/PREPARING (`status_before_reject`), reject fields cleared. Whole bill only.
* **Rules (server, `services/orders.ts`):** kitchen reject needs a role in STAFF/MANAGER/OWNER and, **only when `REJECT_REQUIRES_CLOCK_IN=true`** (default OFF since 2026-12-14: the shift grid is not used yet, user will switch it back on later), for STAFF a clocked-in attendance log today (`clock_out_at` null, not REJECTED); only orders with kitchen items and status NEW/PREPARING; confirm/return are CASHIER/MANAGER/OWNER only and only from `REJECT_PENDING`; a PAID order cannot be confirmed as "nothing paid" and an UNPAID one not as "refunded". While pending or rejected the order cannot be voided, paid, accepted or handed over. Confirm returns every AUTO_DEDUCT row to its own batch (`restoreOrderStock` in `services/fifo.ts`, ORDER_RESTORE rows, DEPLETED batch -> ACTIVE, safe to call twice). `REJECTED` orders are excluded from dashboard sales, order counts, payment mix and top pizzas. The order stays PAID if it was paid: the cashier refunds outside the system (no refund feature).
* **Not a Void:** Void stays MANAGER/OWNER only and keeps its own audit action; the reject flow writes `REJECT_ORDER` (kitchen: reasons, note, previous status), `REJECT_CONFIRM` (counter: resolution, note, kitchen reasons, paid/total, stock rows restored) and `REJECT_RETURN`, shown in the dashboard feed.
* **Checklists are fixed in code:** `server/src/lib/rejectReasons.ts` (codes, validated by Zod) and `client/src/lib/rejectReasons.ts` (labels). Change both together; not editable in Admin.
* **POS alarm:** when a rejection arrives the POS plays a falling three-note alarm (`useRejectAlarm` in `lib/orderAlerts.ts`, a different sound from the kitchen's new-order chime), vibrates, shows the toast, and repeats the alarm every 30 s until the cashier opens the review window (it resumes if the window is closed without deciding). No switch to turn on: the first tap or key press unlocks browser sound (until then the red bar says "tap anywhere to turn the alarm sound on"); it follows the device volume and there is no mute button.
* **Not built:** a mute switch for the POS alarm, rejecting a single line, the cashier starting a reject by themselves, a refund record, reject reasons in the CSV export (its Status column shows REJECTED), LINE messages about rejections.

### Cash calculator (POS)
* `components/CashModal.vue`: opens from `PosView.vue` for CASH when the order is paid now (before `cart.submit()`) and when a Pay Later order is marked paid in the drawer. Amounts are compared in whole satang (no float errors). Cancel returns to the cart/drawer without sending or paying. The received amount and change are display-only: nothing is stored (no schema change); storing them (for a till reconciliation report) would need new columns on `orders` and the user's go-ahead.

### Search on list screens
* `components/SearchBox.vue` + `lib/search.ts` (`matchesQuery`: every typed word must appear in one of the fields, case-insensitive, Thai works) are used on the POS menu grid, Admin menus / ingredients / stock-adjust batches. `/liff/stock` has its own search field. New list screens should use the same component. Not searchable yet: the POS Active orders drawer, kitchen tickets, schedule, dashboard tables.

### Sign out
* `lib/session.ts` `signOutAndLeave(router)` is the only sign-out path: disconnects the order stream, empties the orders list and the cart, calls `/auth/logout`, goes to `/login`. Buttons: POS header, `DesktopShell` sidebar, `LiffShell` header. On `/liff/*` the router guard signs in again on the next visit (real LIFF identity, or `MOCK_STAFF[0]` in mock mode), so sign-out there mainly ends a password session or hands a shared device over.

### Go-live reset migration (`20261214090000_go_live_reset_transactional_data`)
* Data-only migration (no schema change) that runs automatically ONCE per database on the deploy that contains it. It keeps users, menu items, sizes, recipes and ingredients, and deletes orders, order lines, stock batches and stock transactions, shifts, attendance logs and audit logs; order numbers restart at CB-1001. Written to clean production after the POS tests; real opening stock must then be received at `/liff/stock` (until then orders still go through with stock warnings) and the manager creates the real shifts in `/schedule`.
* It is destructive and has no undo (no backup is taken). Do not merge it into `main` or push without the user's explicit go-ahead; it also wipes the same tables in any local database that runs `migrate dev/deploy` afterwards (the catalogue survives). Once it has run on production, new work must not add more data-deleting migrations.
* Rehearsed on a throwaway database with orders, a void, stock and shifts: master data counts unchanged, everything else 0, first new order CB-1001.

### Production data rules
* The seed is NOT run on Railway and never overwrites existing rows (`update: {}`); migrations carry the schema only. Change production menus/ingredients either in `/menu-stock` or with `catalog-sync.ts` (always run the dry run first; `replace --apply` deletes catalogue rows that history does not reference and hides the ones it does).
* To run it against production: set `DATABASE_URL` to the Railway **public** URL for that one command only, never write the URL into a file in the repo, and never run `--apply` without the user's go-ahead.

### Working agreement and where to resume (for the next session)
* The user writes in Thai; reply in Thai. Workflow they use: ask for a change -> work on a feature branch off `main` and commit (end commit messages with the `Co-Authored-By` line from the session) -> report what changed and what was/was not verified -> the user says "merge and push to main" -> merge with `--no-ff`, run `npm run typecheck` + `npm run build` first, push, delete the merged branch. Never push, merge, deploy or write to production without that explicit go-ahead.
* Local state: Docker Postgres `cowabunga-pg` holds the user's real catalogue plus test orders and `ZZ ...` rows; it is the source for `catalog-sync.ts export`. `npm run dev` from the repo root; `docker start cowabunga-pg` first if the machine restarted. No browser tool is available, so UI changes are verified by typecheck, build, Vite compile and API tests only; ask the user to click through on the iPad / phone.
* Production (Railway) catalogue was replaced on 2026-12-12 with the local one (see Production data rules). Still open on production, owned by the user: receive stock for the 6 new ingredients, add pizza recipes, fix drink recipes bound to the wrong bottle, set the Half & Half price, rotate the Postgres password (URL was pasted in chat) and the seeded user passwords.
* Next candidate work: LINE step C (real LINE credentials + a phone test) and step D (trial with real orders), see Roadmap. Steps A (kitchen message) and B (account linking, Staff & LINE) are built and merged.

### Roadmap / next steps (not built)
* **🔜 TOP PRIORITY for the next LINE work (owner, 2026-12-15) but BLOCKED: creating the LINE Official Account needs LINE's review of the account details first, so start only once the OA is approved and a token exists. Do not build it before that.** **Next LINE work, scope decided 2026-12-15 (plan only, not built):** use the Messaging API ONLY for Managers (daily summary / list of ingredients to reorder: low stock below `minStockThreshold` and expiring soon) to limit scope and message credit; the order message to the kitchen stays paused. Proposed: one message per Manager per day at 08:00 Bangkok, nothing sent on days with nothing to report, a Railway switch (default off), no schema change, no repeat after a restart. Needs a Messaging API channel + Official Account + token and each Manager adding the OA as a friend. Details in `docs/LINE-NOTIFY-PLAN.md`.
* **⏸ The kitchen LINE message is PAUSED (2026-12-15, free plan = 300 messages a month; revisit with the LINE OA marketing / customer-ordering work). Only the LIFF part of step C is live work.** **LINE Messaging API for new orders (steps A and B built; step C = real LINE credentials and a phone test, step D = real-order trial are open. Read `docs/LINE-NOTIFY-PLAN.md` and the sections "Kitchen LINE message" and "LINE account linking" before touching it):** the message, recipients (clocked-in LINE_COOK, else HeadShift) and the Admin "Staff & LINE" invite/unlink are built. Still needed from the owner: one LINE Provider with a LINE Login channel (LIFF, Endpoint URL = site root) and a Messaging API channel, `LINE_CHANNEL_ACCESS_TOKEN` / `VITE_LINE_LIFF_ID` on Railway, mock flags off, staff added as friends of the Official Account, a check of the monthly push quota. Then each staff member links their LINE with an invite. Complements the in-page alerts, which need the page open.
* **PREP production batches:** make-batch action that FIFO-deducts RAW inputs and creates a PREP batch with its own expiry.
* **Packaging auto-deduct per order** (boxes per size; not scaled by `portionFactor`).
* **Web Push** (service worker + VAPID) only if alerts must work with the app closed outside LINE.
* Pizza recipes and drink-to-bottle recipe fixes on production (data, not code).
* **Upgrade Prisma v6 -> v7 (deferred, user: "decide later"):** the only fix for the 4 high `npm audit` advisories (Prisma CLI tooling chain, not runtime code) and the way to stay supported once v6 stops getting fixes. Do it as its own task AFTER go-live has settled, never together with feature work: (1) read the official v6 -> v7 upgrade guide first (from memory it needs `prisma.config.ts`, a PostgreSQL driver adapter, a new generator/output setup and different `.env` loading; verify); (2) work on a branch and rehearse the whole chain on a throwaway database with production-like data: `migrate deploy`, seed, orders + FIFO, `catalog-sync`, and the exact Railway build and pre-deploy commands; (3) take a backup of the production database and pick a quiet time; (4) only then update the "DO NOT upgrade Prisma / DO NOT create `prisma.config.ts`" constraints in section 0. Until the user says go, those constraints stay in force.

### Implementation notes worth knowing
* **Dev:** run `npm run dev` from the **repo root** (starts API :3000 + Vite :5173). Running Vite alone gives `ECONNREFUSED 127.0.0.1:3000` (502). The Vite proxy targets `127.0.0.1` on purpose (`localhost` resolves to IPv6 and fails).
* **Order flow decisions:** Pay Later orders can be handed over (`READY → COMPLETED`) **before payment**; `COMPLETED + UNPAID` orders stay in the POS "Active orders" drawer until "Mark paid" (hidden from the kitchen view). Stock shortfall never blocks an order: FIFO deducts what exists and the API returns `stockWarnings`. Void can return the stock (see "Void order" below). Dashboard sales are counted by `paidAt` (Bangkok day), excluding VOID.
* **Shift storage:** `shifts.shift_date` = Bangkok calendar date stored as UTC midnight; start/end are real UTC instants. HeadShift is always queried from `shifts` (`verifyHeadShift`), never stored on the user.
* **Design source:** `docs/designs/` folders are named `01-pos-cashier`, `02-owner-dashboard`, `03-liff-kitchen`, `04-liff-clockin`, `05-liff-stock`, `06-staff-schedule`, `07-admin-master` (differs from the table in section 3). `docs/URS.md` is empty. Stitch HTML uses `#FFD100`/`#252121`; the app uses the mandated `#FFD000`/`#181818` with Stitch token names kept in `client/src/style.css`.
* **Chart palette:** brand teal/olive fail the dataviz validator on dark cards, so `PaymentMixChart.vue` uses `#FFD000`, `#2BB3B3`, `#B59A3E` with direct labels + table.
* **Windows tooling:** very long single shell commands are rejected; write scripts to files. Package scripts at the root use `npm --prefix`.

### Known limitations / TODO (not blockers for the demo)
* Not tested with real LINE LIFF or on a physical iPad/phone (Mock + desktop browser only). No automated tests. The new-order sound/notification, the options window and the other UI added on 2026-12-12 were verified by typecheck, build, Vite compile and API tests, not by clicking through a browser.
* Menu photos are missing (cards show the styled fallback); set `imageUrl` in `/menu-stock` after adding files to `client/public/images/menu/`. Logo PNG has a dark box (needs a transparent version).
* Clock-in time window is not enforced; the HeadShift Reject button has no reason field (API accepts `note`); a manager cannot override HeadShift approvals (by design).
* `LIFF_MOCK=true` on the live site lets anyone sign in as demo staff; set both mock flags to `false` and configure LINE credentials before real use.
* Stale `server/generated/prisma` folder may exist locally (git-ignored, unused).

## 1. Project Overview & Tech Stack

**Cowabunga Bangkok Service** is an all-in-one Pizzeria Management Demo combining iPad POS, LINE OA/LIFF Staff Operations, Dynamic HeadShift Verification, FIFO Auto-Deduct Inventory, and an Owner Dashboard.

* **Frontend (`client/`):** Vue 3 (Composition API, `<script setup>`) + Vite + TypeScript + Tailwind CSS + Pinia + Vue Router + Chart.js (`vue-chartjs`) + `@line/liff`
* **Backend (`server/`):** Node.js + Express + TypeScript + Zod + **Prisma v6 (`prisma@6`, `@prisma/client@6`)** + PostgreSQL + `@line/bot-sdk`
* **Auth:** JWT (`HttpOnly` cookie or `Bearer` token) for Web + LINE LIFF ID Token verification exchanged for App JWT.
* **Real-time:** Server-Sent Events (SSE) for live Order status updates across Cashier, Kitchen (`/liff/orders`), and Dashboard.
* **Deployment Target:** **Railway** (Single Unified Web Service + Railway PostgreSQL).

## 2. Visual Identity, Images & Design Alignment (MANDATORY)

All UI components MUST strictly follow the **Cowabunga Bangkok** dark-mode brand system defined in `DESIGN_AGENT.md` and match the exported Stitch mockups in `docs/designs/`:

* **Canvas / Brand Black:** `#181818`
* **Elevated Surface / Card:** `#222222` – `#262626` with subtle `1px` border (`#3A3528` / `#333333`)
* **Primary Accent / CTA (Brand Yellow):** `#FFD000` (paired with `#181818` dark bold text; pill-shaped `rounded-full` buttons)
* **Secondary / Chart Accents:** Olive Gold (`#786A38`), Deep Teal (`#006B6B`)
* **Semantic Statuses:** Success/Verified (`#22C55E`), Warning/Expiring (`#F97316`), Danger/Void/Low Stock (`#EF4444`)
* **Typography:** Bold condensed uppercase display headings + clean geometric body with `tabular-nums` for prices, quantities, and timestamps. Minimum **48×48px** touch targets on `/pos` and `/liff/*`.
* **Menu Images & Fallback UI:**
  * Store static brand/menu images in `client/public/images/` (e.g., `/images/logo.png`, `/images/menu/margherita.jpg`). If `docs/assets/` exists, copy its contents into `client/public/images/`.
  * Every menu card MUST gracefully handle `imageUrl === null` or broken image (`@error`) by rendering a styled dark-mode fallback card (brand icon/placeholder) — never show broken image icons.

## 3. Screen & Route Map (7 Stitch Screens)

Build screens one route at a time, matching the corresponding design file in `docs/designs/`:

| Route | Device / Allowed Roles | Design Reference | Primary Functionality (`docs/URS.md`) |
| ----- | ----- | ----- | ----- |
| `/pos` | iPad Landscape / `CASHIER`, `MANAGER`, `OWNER` | `docs/designs/01-pos-cashier.png` | Menu grid, cart, Pay Now/Later, payment method pills, send to kitchen. **No delete/report buttons.** |
| `/dashboard` | Desktop / `OWNER`, `MANAGER` | `docs/designs/02-owner-dashboard.png` | Daily KPIs, payment method chart, top pizzas, low-stock/expiring alerts, attendance & audit feed. |
| `/schedule` | Desktop / `MANAGER`, `OWNER` | `docs/designs/03-manager-schedule.png` | Weekly shift grid, duty tags, `HEADSHIFT` badge assignment, clock-in verification status, Payroll CSV export. |
| `/admin` | Desktop / `ADMIN`, `OWNER` | `docs/designs/04-admin-master.png` | Menu & Recipe (BOM) auto-deduction editor, Ingredient shelf-life setup, emergency stock adjust. |
| `/liff/orders` | Mobile / `STAFF`, `MANAGER`, `OWNER` | `docs/designs/05-liff-orders.png` | Incoming kitchen orders with elapsed timer, `Accept Order` (`PREPARING`) and `Mark Ready` (`READY`). |
| `/liff/clock-in` | Mobile / `STAFF` (incl. Dynamic HeadShift) | `docs/designs/06-liff-clock-in.png` | Today's shift/duty card, `Clock In`/`Out` CTA, plus HeadShift `Confirm`/`Reject` approval card. |
| `/liff/stock` | Mobile / `STAFF`, `ADMIN`, `MANAGER` | `docs/designs/07-liff-stock.png` | `Stock In` (with expiry date) vs `Waste / Out`, plus list of batches expiring within 2 days. |

"Each Stitch export in docs/designs/ contains .png and .html (Tailwind) reference files. Convert their layout and Tailwind classes into reactive Vue 3 (.vue) components bound to real APIs — do NOT copy or serve raw static HTML."

## 4. Repository Structure & Railway Deployment Rules

Express serves the built Vue app (`client/dist`) in production on the same HTTPS domain to eliminate CORS issues and simplify LINE LIFF setup.

```text
/
├── client/                 # Vue 3 + Vite + TypeScript + Tailwind
│   ├── public/images/      # Static logo & menu images (served at /images/...)
│   └── src/
│       ├── views/          # pos/, dashboard/, schedule/, admin/, liff/
│       ├── stores/         # Pinia stores
│       └── router/         # Vue Router with meta.allowedRoles guards
├── server/                 # Express + TypeScript + Prisma v6
│   ├── prisma/
│   │   ├── schema.prisma   # 12-table source of truth (LOCKED)
│   │   └── seed.ts         # Idempotent demo seed (run via tsx)
│   └── src/
│       ├── middleware/     # verifyToken, requireRole, verifyHeadShift
│       ├── routes/         # /api/auth (incl. LINE link), /api/orders, /api/stock, /api/shifts, /api/dashboard, /api/admin (incl. /admin/staff)
│       ├── lib/            # env, time, reject reasons, delivery platforms, invite tokens
│       └── services/       # FIFO deduction, SSE broadcaster, LINE helpers (text/Flex/links), kitchen LINE notify
├── docs/
│   ├── URS.md              # Business requirements (v0.2)
│   └── designs/            # Exported Stitch screenshots (01–07)
├── DESIGN_AGENT.md         # Visual system & Stitch brief
├── package.json            # Root orchestrator scripts
└── AGENTS.md
```

### Railway Deployment Rules (CRITICAL)

1. **Port Binding:** Express MUST listen on `Number(process.env.PORT) || 3000` bound to `0.0.0.0`.
2. **Healthcheck:** Expose `GET /api/health` returning `200 OK` `{ "status": "ok" }`.
3. **Static Serving:** When `NODE_ENV=production`, Express MUST serve `client/dist` and fallback all non-`/api/*` GET requests to `client/dist/index.html` (Vue Router history mode).
4. **Prisma v6 Migrations:** Set Railway's **Pre-deploy Command** to `npx prisma migrate deploy --schema=server/prisma/schema.prisma`. NEVER run `prisma migrate dev` in production.

## 5. Standard Commands

* **Database (`server/`):**
  * `npx prisma migrate dev --name <name>` — Create and apply local/dev migrations.
  * `npx prisma db seed` — Seed demo users, menus, recipes, batches, and today's shifts (`tsx prisma/seed.ts`).
* **App (Root `package.json`):**
  * `npm run dev` — Run Vite dev server (proxying `/api` to Express) and Express `tsx watch` concurrently.
  * `npm run build` — Run `prisma generate`, compile `server/` (`tsc`), and build `client/` (`vite build`).
  * `npm run start` — Production entrypoint (`node server/dist/index.js`).
  * `npm run typecheck` — Run `vue-tsc --noEmit` and `tsc --noEmit`.

## 6. Core Domain, Security & Demo Guardrails (NON-NEGOTIABLE)

1. **Two-Layer RBAC:**
   * Frontend: Vue Router `beforeEach` checks `meta.allowedRoles`.
   * Backend: Every protected `/api/*` route MUST enforce `verifyToken` + `requireRole([...])`. Never trust client-side checks alone.
2. **Dynamic HeadShift Verification:**
   * Do NOT store `HEADSHIFT` as a static role in `users` or JWT.
   * On Clock-in/out approval endpoints, query `shifts` in PostgreSQL to verify the actor has `isHeadShift: true` for that active shift date.
3. **No Hard Delete on Financial Data** (the Reject flow below is the one approved exception to "cancel = Void by MANAGER/OWNER": it never deletes anything either, and has its own statuses and audit actions):
   * NEVER `DELETE` rows from `orders` or `order_items`.
   * Cancellations MUST set `paymentStatus = 'VOID'`, require `MANAGER` or `OWNER` role, and insert an `audit_logs` entry (`VOID_ORDER`, `actorId`, `reason`).
4. **Order & Payment State Separation:**
   * `orderStatus`: `NEW` | `PREPARING` | `READY` | `COMPLETED` | `CANCELLED` | `REJECT_PENDING` | `REJECTED` (the last two are the kitchen reject flow, see "Reject order" in section 0)
   * `paymentStatus`: `UNPAID` | `PAID` | `VOID`
5. **FIFO Stock Deduction:** Confirming an order MUST deduct ingredients from `inventory_batches` (`status = 'ACTIVE'`, ordered by `expiresAt ASC NULLS LAST` then `receivedAt`) inside a `prisma.$transaction`, logging each deduction in `stock_transactions`.
6. **Timezone:** Store UTC timestamps in PostgreSQL; calculate daily sales cutoffs, shift dates, and expiry alerts using `Asia/Bangkok` (`UTC+7`).
7. **LINE LIFF Demo / Mock Mode (`VITE_LIFF_MOCK=true`):**
   * When `VITE_LIFF_MOCK=true`, allow `/liff/*` routes to run in a standard browser without live LINE OA credentials, displaying a subtle dev switcher to toggle between seeded staff (`Beam S. (HeadShift)` and `Top P. (Line Cook)`).
   * If `LINE_CHANNEL_ACCESS_TOKEN` is unset on the server, log outgoing Flex Messages to the console instead of failing the request.

## 7. Phased Implementation Plan

* [x] **Phase 1 (DONE):** Express core (`health`, `auth`, `RBAC`, `menus`, `orders` + FIFO deduction + `VOID` + SSE) + Vue 3 scaffold + Login + `/pos` + `/liff/orders` (with Mock LIFF switcher & menu image fallback).
* [x] **Phase 2 (DONE):** Shift/Attendance APIs (Dynamic HeadShift check) + Stock In/Waste APIs + `/schedule` + `/liff/clock-in` + `/liff/stock`.
* [x] **Phase 3 (DONE, deployed to Railway):** Admin Master & BOM APIs + Owner Dashboard analytics APIs + `/admin` + `/dashboard` + Railway production build (`client/dist` served by Express).
* [x] **Phase 4 (DONE, pushed 2026-12-12 to 2026-12-14):** admin delete for menus/ingredients; pizza sizes + Half & Half; Delivery payment category; stock item kinds (Raw/Prep/Resale/Supplies, supplies without expiry); add-ons inside the pizza options window; new-order sound + notification on the kitchen screen; catalogue sync script (`export` / `sync` / one-off `replace`); cash received/change calculator at the POS; POS fits the visible iPad screen (no page scroll, pay button stays in view); page scroll lock behind dialogs; sign out on every screen (shared helper, clears cart); search on item lists; Admin "Add New Menu" button under the menu list. Details in the sections of section 0 and in `Function.md`.
* [x] **Phase 5 (DONE, pushed 2026-12-14):** Send-to-kitchen switch per menu item; kitchen Reject order flow (with stock return and audit) and the POS alarm sound for it; self-reconnecting live feed; kitchen LINE message (clocked-in cooks, else HeadShift, merged within 60 s); LINE account linking by one-time invite link and Admin "Staff & LINE" tab; Reject no longer needs a clock-in (`REJECT_REQUIRES_CLOCK_IN`, default off); Delivery platform (Grab / LINE MAN / ShopeeFood); Void on the Owner dashboard with optional stock return. Details in the sections of section 0 and in `Function.md`.
* [ ] **Phase 6 (PLANNED):** see "Roadmap / next steps" in section 0 (LINE steps C-D, multi-duty shifts, Prisma v7).

## 8. Required Environment Variables

Maintain a `.env.example` covering:

* `DATABASE_URL` (Railway internal `${{Postgres.DATABASE_URL}}` in prod; `DATABASE_PUBLIC_URL` for local dev)
* `JWT_SECRET`
* `APP_URL` (Railway public HTTPS URL)
* `VITE_LIFF_MOCK` (`true` for browser demo, `false` when using real LINE LIFF)
* `VITE_LINE_LIFF_ID` (Optional while mocked)
* `LINE_CHANNEL_ACCESS_TOKEN` & `LINE_CHANNEL_SECRET` (Optional while mocked)

## 9. Out of Scope (DO NOT BUILD)

* LINE MAN or third-party delivery API integrations.
* AI/OCR receipt scanning for automated stock-in.
* Customer-facing order tracking or marketing broadcast tools.
* Full tax invoice / accounting compliance modules.
* Physical thermal printer drivers.