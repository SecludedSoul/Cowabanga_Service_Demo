# Function.md: what the system can do today

Cowabunga Bangkok Service (demo). Everything below is built, merged to `main` and deployed on Railway unless marked otherwise.
*Last updated: 2026-12-30.* Technical rules and project status live in `Claude.md`; deploy steps in `DEPLOY.md`.

## 1. Who can use what

| Screen | Device | Roles |
| --- | --- | --- |
| `/login` | any | everyone (password or 4-8 digit PIN; login attempts are throttled) |
| `/pos` | iPad landscape | CASHIER, MANAGER, OWNER |
| `/liff/orders` (kitchen) | phone / tablet | STAFF, MANAGER, OWNER |
| `/liff/clock-in` | phone | STAFF (a HeadShift also sees approvals) |
| `/liff/stock` | phone | STAFF, ADMIN, MANAGER |
| `/dashboard` | desktop, iPad or phone | OWNER, MANAGER |
| `/schedule` | desktop | MANAGER, OWNER |
| `/admin` (Admin back office: **Staff & LINE**) | desktop | ADMIN, OWNER |
| `/menu-stock` (Menu & Stock: menus and recipes, ingredients, stock adjust) | desktop | ADMIN, OWNER |
| `/liff/link?token=…` (opened from an invite link) | phone, inside LINE | anyone holding a valid invite |

Access is checked twice: the router blocks screens by role, and every API route re-checks the role. **HeadShift** is not a role: it is read from the `shifts` table for the day (the staff member the manager marked as head of that shift).
In demo mode (`LIFF_MOCK`) staff screens run in a normal browser with a switcher between two demo staff (Beam S. = HeadShift, Top P. = Line Cook).

## 2. Selling (POS, `/pos`)

- **Menu grid** with a search box and category tabs (All, Signature Pizzas, Drinks), photo or branded fallback card, and a "from ฿" price for sized pizzas. Add-ons are not sold from the grid; they are ticked on the pizza.
- **Options window** when a pizza is tapped:
  - Pizza with sizes: choose **Small tray / Medium tray / Slice** and, on the same screen, tap optional **add-ons** (extra cheese, dips...) shown as small photo blocks. Nothing ticked = no add-on.
  - **Half & Half:** step 1 choose the tray size (Small or Medium) and the pizza on each half; step 2 choose add-ons. Priced like any menu item, per size.
  - A pizza with one size and no add-ons configured goes straight into the cart. Drinks go straight into the cart.
  - The window has a fixed size and scrolls inside, so a long menu never breaks the layout.
- **Cart:** quantity +/-, remove, lines show size, halves and `+ add-on` notes; identical lines merge (same pizza, size, halves and add-ons). The server recalculates every price; the client only sends ids.
- **Pay Later is the default** (the cart starts on Pay Later and returns to it after each order). With Pay Later the cart shows **no payment method**: it is chosen when the bill is paid (Orders › Mark paid); until then the order card, the dashboard list and the CSV read "Pay later". Choosing Pay Later after picking Delivery under Pay Now clears the Delivery platform, app price and code.
- **Pay Now or Pay Later**, with payment category **Cash / PromptPay / Card / Delivery** shown only for Pay Now (a delivery-app order is therefore taken as Pay Now) (Delivery is only a label for delivery-platform orders taken at the counter; there is no delivery integration). Choosing **Delivery** shows **Grab / LINE MAN / ShopeeFood** and one must be picked before the order can be sent (or an unpaid order marked paid as Delivery); the ticket then reads "Delivery · Grab". More platforms can be added later with one line each in the code.
- **Delivery price and app order code:** delivery apps charge their own prices (promos, codes), so for a Delivery order the cashier **types the price shown in the app** ("Price in the app") and may type the **app's order code** (letters and numbers, e.g. GF-4821). That price is what the order is charged and what the Dashboard and CSV count as sales; the menu price is kept beside it (CSV column "Menu price THB"). The code shows on the order card, **on the kitchen ticket (with the app name)** and in the CSV. Other payment methods always charge the menu price. When a Pay Later order is settled as Delivery the price is asked too (pre-filled if it was already a Delivery order).
- **Notes on any item:** every cart line has a note button (e.g. "less cheese", "well-done crust"), for any menu item and any payment method. The note is printed on the cart line, the Orders drawer, the **kitchen ticket (highlighted)**, the dashboard order list and the CSV Items column. Lines with different notes stay separate; the same note merges.
- **Cash calculator:** when the payment is Cash, a window opens to take the money: total due, keypad (also works from a keyboard), banknote shortcuts (+20 / +50 / +100 / +500 / +1000, they add up), **Exact**, and the **change to give back** (or "still to pay" in red). Confirm is only possible once the received amount covers the total. It opens on **Pay Now + Cash** when sending the order, and on **Mark paid + Cash** in the Active orders drawer for Pay Later orders; the change is repeated in the confirmation toast. Other methods skip it. The amount received is only a helper and is not stored; the order is recorded as paid for its exact total.
- **Send to kitchen:** creates the order, deducts stock, and shows a warning toast if stock records were short (a shortfall never blocks a sale).
- **Counter-only orders:** if every item in the cart is switched off for the kitchen in Menu & Stock (e.g. only water), the cart says so, the button reads "Place Order (no kitchen)" and the order starts as **Ready**: hand it over from Active orders. Stock and payment work as usual.
- **Active orders drawer:** live list with status, items and add-ons; mark paid (choose method), hand over, and see handed-over-but-unpaid orders until they are paid.
- **Add items to an unpaid bill:** when a Pay Later customer orders more, the cashier opens Orders and taps **Add items to this bill** on that bill (only unpaid, non-Delivery bills that are not being rejected; also after the first items were handed over). The cart switches to "Adding to bill #CB-…" (no payment choices; it shows the extra amount, the bill so far and the new bill total; **Cancel** goes back to a normal order and keeps the lines), and the button reads **Add to Bill #… & Send to Kitchen**. The extra items become **their own kitchen ticket** ("Extra for #CB-…" on the kitchen screen), with their own number, stock deduction, Accept/Ready/hand-over and Reject; the first order is not touched. In the drawer the orders of one bill are shown as **one bill** with every order's status, one **bill total** and one **Mark paid · whole bill** (cash calculator for the whole amount), which pays every unpaid order of the bill at once with the same method and time. A bill with added items cannot be paid as Delivery, and cannot be paid while one of its orders waits for a reject decision. Void works per order (dashboard). The dashboard counts a bill once in orders and the payment mix (sales are unchanged), and the CSV has a last column **Added to bill**.
- **Split pay (each person pays for their own items):** on an unpaid, non-Delivery bill in Orders, **Split pay · each person pays their items** opens a window listing the bill's lines (added orders included, a pizza with its add-ons as one line). The cashier taps what this person had and sets how many with − / + (e.g. 2 of 4 waters), or taps **Select everything left**; picks **Cash / PromptPay / Card** (Cash opens the cash calculator for this person's amount) and takes the payment. A **receipt with only those items** prints ("Split pay: part 2 of bill #CB-…", its own total and VAT, its own method). Repeat for the next person; the window shows Bill / Paid / Left, and paid lines are struck through. When nothing is left the whole bill becomes **Paid** with method **Split pay**. Once part of a bill is paid, the drawer shows "Paid … · Left …", the bill can only be finished with Split pay (no Mark paid), items can still be added to it, and the kitchen cannot reject an order that is partly paid. A pizza's add-ons are always paid with the pizza; when the last units of a line are paid they take any satang left over, so the parts always add up to the bill exactly. Receipts lists every part as its own line ("Split part 1", method, amount) with **Print** again; there is no single receipt for a split bill.
- **Shop printer (a server inside the shop network with `PRINTER_HOST`, or production through the Print Bridge program running on the kitchen's always-on Android phone since 2026-12-27 (Termux; a shop computer can stand in)):** every order with kitchen items prints a **kitchen ticket** at once (order number, time, "EXTRA for bill #…" for added items, Delivery platform + app code, only the kitchen items with size, Half & Half flavours, add-ons and notes, no prices, and "Don't forget to ACCEPT this order in the system"; the printer beeps on the cut). When a bill is **paid** (Pay Now, or Mark paid), a **receipt** prints: company header, RECEIPT / ABBREVIATED TAX INVOICE (VAT INCLUDED), order number(s) of the whole bill, date, cashier, items with amounts (`n x price` under multi-quantity lines, add-ons, notes), TOTAL, value before VAT and VAT 7% (total x 7/107), paid-by. A **Delivery** receipt shows the platform and app order code, lists the items without amounts and one total = the app price. Since 2026-12-31 the slip is a plain **RECEIPT** (VAT included, VAT 7% shown): no TEST PRINT banner, no "tax invoice" title and no document number line, because an abbreviated tax invoice still needs the Revenue Department's approval of the POS and a running number (postponed). **Receipts** button in the POS header (shown only when this server can print): today's paid bills, newest first, **Print** again (marked REPRINT); only today's bills; Cashier, Manager and Owner. Slips are English only: the note box warns that Thai prints as "?". If the printer or the bridge is not there, the slip is skipped and selling goes on (a slip waits at most 2 minutes for the bridge); the Receipts button appears only while printing is possible.
- **Rejected orders:** a red bar under the header, a message, a vibration and an **alarm sound** (falling three notes, repeated every 30 seconds until the cashier opens the review window; the first tap on the screen unlocks the sound, and it follows the device volume) when the kitchen rejects an order; "Review" opens a window with the kitchen's reasons, the items and whether it was paid, where the cashier picks what happened with the customer and confirms the cancellation (stock returns) or sends it back to the kitchen.
- Live clock (Bangkok time), connection indicator, sign-out.

## 3. Kitchen (`/liff/orders`)

- Live ticket list (server-sent events) with elapsed timers; new tickets are highlighted.
- **Accept order** (NEW -> PREPARING, shown as "In oven") and **Mark ready** (-> READY). Add-ons show as `+ name` under their pizza.
- **New-order alerts** (switch at the top): a loud beep (three rounds of a rising two-tone beep), vibration, banner, flashing tab title, browser notification when the page is hidden and permitted, and a screen wake lock. Also announces orders that arrived while the connection was down. **Reminder:** while an order is still **New** (nobody has accepted or rejected it), a faster, higher four-beep sound plays again **every 30 seconds** with a banner "Accept #CB-…" (or "N orders waiting for Accept") and how long it has waited; it stops as soon as someone accepts or rejects it on any screen (this one, another phone or LINE). **Test sound** button to set the phone's volume (a web page can only be as loud as the phone's media volume).
  Limits: needs one tap to turn on, the page must stay open, and iOS Safari / LINE's in-app browser have no browser notifications (chime and banner still work).
- Handed-over orders that still await payment belong to the cashier and are hidden here.
- **LINE message for new orders: PAUSED on purpose (owner decision 2026-12-15), built but switched off.** The free LINE plan allows only 300 messages a month, so it will be reworked together with the LINE Official Account marketing and customer-ordering project. Turn it back on with `LINE_KITCHEN_PUSH=true` (restart only). Until then the kitchen relies on the new-order chime and banner above. Staff screens still sign in through LINE LIFF as before. How it works when on (needs LINE configured and accounts linked; in demo mode it prints to the server log): when an order with kitchen items is placed, clocked-in LINE_COOK staff of the day get a short text with the order number, the kitchen items and a link that opens this page inside LINE; if nobody is clocked in it goes to the HeadShift. Orders arriving within 60 seconds of the last message are merged into one. Water-only orders send nothing.
- **Reject order** button on NEW / PREPARING tickets: tick the reasons (ingredient ran out, equipment, too busy, cannot make it now, other + note), confirm "are you sure", and the ticket turns red and waits for the cashier; it returns to normal if the cashier sends it back.
- **Only what the kitchen makes:** an order with nothing to cook (all items "Send to kitchen" off) never appears here, and in a mixed order (pizza + Coke) only the kitchen items are listed. Tickets are oldest first, so the newest is at the bottom; each shows a **Queue number** (place in the work line, ready orders get none) and the **time it came in** (Bangkok), next to the order number and timer.

## 4. Orders, payment and stock rules (server)

- Order status `NEW -> PREPARING -> READY -> COMPLETED` (an order with no kitchen items is created directly as `READY`); payment status `UNPAID -> PAID` or `VOID`. Pay-Later orders can be handed over before payment.
- **Menu changes reach an open POS by a refresh, not live:** edits made in Menu & Stock show on the POS after the cashier taps the **Refresh menu** button (circular arrow in the header; a toast says what changed), when the tablet's tab comes back into view, or at the latest within 5 minutes. A cart line whose item was switched off in the meantime turns red ("No longer on the menu") and Send is blocked until it is removed; prices on the cart follow the new menu. (Orders, unlike the menu, do update live.)
- **Void** (MANAGER/OWNER only, reason required) cancels an order that should never have been rung up. The order is kept (never deleted), leaves the sales totals, and is written to the audit log. The dialog asks whether to **return the ingredients to stock** (tick for an order keyed in by mistake; untick if the food was already made) and has an "are you sure" step. A paid order is not refunded by the app: the cashier gives the money back. It is done on the **Owner dashboard** (`/dashboard`, Owner and Manager), in the **Today's orders** section at the bottom: every order of the day, newest first, voided ones greyed with the reason, and a **Void order** button on each normal order. Cashiers have no Void (it is not on the POS).
- **Reject order** (kitchen cannot make it, a different thing from Void): the kitchen rejects the whole order with ticked reasons and an "are you sure" step (any kitchen staff; the "must be clocked in" check is switched off for now, see `REJECT_REQUIRES_CLOCK_IN` in `DEPLOY.md`), the order waits as `REJECT_PENDING`, and the cashier either confirms (picks what happened with the customer; stock is returned in full, the sale stops counting, a paid order must be refunded by hand) or sends it back to the kitchen. Every step is audited (`REJECT_ORDER`, `REJECT_CONFIRM`, `REJECT_RETURN`) and shown in the dashboard feed. While pending or rejected the order cannot be voided, paid or handed over.
- **FIFO stock deduction** inside one transaction: oldest expiry first (items with no expiry last), every deduction logged as a stock transaction. Fractional needs are summed across the whole order and rounded once (8 slices of one pizza = exactly 1 dough ball).
- **Sizes:** one recipe per pizza, scaled per size by a portion factor (placeholders: Medium 1, Small 0.6, Slice 0.125, adjustable in Menu & Stock).
- **Half & Half:** no recipe of its own; each flavour's recipe is deducted at half a portion of the chosen size.
- **Add-ons:** each ticked add-on is its own priced order row under the pizza, charged per pizza, with its own recipe deducted once per pizza (not scaled by size). Only valid on pizzas, active add-on items, no duplicates.
- **Split pay rules:** each part is stored as a payment (method, amount, cashier, time) with the lines and quantities it covered; the server checks every line belongs to the bill, is a main line (not an add-on) and still has that many left (409 otherwise, e.g. when two cashiers pay the same item), and locks the bill while it records the part. When every line of the payable orders is paid, all of them become PAID with method SPLIT and one paid time. A void or a confirmed reject of the bill's last unpaid order also finishes the bill when everything else is paid. Delivery orders cannot be split.
- Order numbers (`CB-1001`...), today's list, active list, and a live event stream for POS, kitchen and dashboard.
- **Backup status on the dashboard** (Owner, Manager): when the daily database backup last succeeded, and a red "Database backup is overdue" bar when that is more than 26 hours ago.

## 5. Stock (`/liff/stock`, mobile)

- **Stock In** with quantity and expiry date (defaulted from the item's shelf life); supplies need no expiry date.
- **Waste / Out** with a reason.
- **Expiring soon** list (batches inside the alert window, supplies excluded).
- Kind filter chips (All / Raw / Prep / Resale / Supplies), search, and a kind tag on each item. Touch targets are at least 48 px.

### Stock item kinds

| Kind | Meaning | Examples |
| --- | --- | --- |
| Raw | bought ingredients | flour, cheese, basil, canned tomato |
| Prep | made in-house from raw | dough ball, tomato sauce, honey sauce |
| Resale | bought and sold as-is (1:1 recipe with a drink menu item) | water, soda |
| Supplies | consumables: no expiry, never in a recipe | sponge, bin bags, pizza boxes |

Supplies are skipped by expiry alerts but still raise low-stock alerts; they are adjusted by hand. Prep items are received like other stock today; automatic production batches are planned.

## 6. Menu & Stock (`/menu-stock`) and Admin back office (`/admin`)

Two separate pages, both for ADMIN and OWNER only (other roles are sent to their own home page, and the API refuses them). **Menu & Stock** has the first three groups below (menu and recipes, ingredients, stock adjust). **Admin** (back office) is for accounts and system things and today holds only **Staff & LINE**.

**Menu and recipes (BOM)**
- **Menu list:** search box (name, Pizza / Drink / Add-on), the list scrolls on its own with a sticky header, and the large yellow **Add New Menu** button sits right under the list box, so it is always in view and never mixed up with the recipe editor on the right.
- Create / edit / activate / deactivate menu items (name, category Pizza / Drink / Add-on, description, price, photo upload or picture link, Half & Half flag). **Send to kitchen** is a tick box in the right-hand panel of the selected item (saves on tick, not part of the Edit dialog; default on, a newly created Drink starts off; for an add-on the panel says it follows its pizza): it decides whether the kitchen sees the item, and items switched off also show "Counter only" under their name. Each order line keeps a snapshot of the setting, so changing it later never alters old orders. Add-ons follow their pizza.
- **Category buttons** above the menu list: All, Pizza, Drink, Add-on, each with its count; they work together with the search. Add New Menu starts in the chosen category.
- **Delete** a menu item only if no order ever used it (as an item or as a Half & Half flavour); otherwise a clear message explains and recommends turning Active off.
- **Sizes editor:** Small / Medium / Slice with price, portion factor and active flag (saving syncs the base price to Medium, else the cheapest). Half & Half allows Small and Medium only.
- **Recipe editor:** ingredient + quantity per pizza (supplies are excluded from the picker).

**Ingredients**
- Search box (name, kind, unit) plus filter tabs with counts, kind dropdown per item, unit, low-stock threshold, default shelf life, alert-before-expiry days, Active flag, Save only when changed, Delete (blocked with an explanation if a recipe or stock history uses it).
- Add a new ingredient with its kind. Changing an ingredient that is in a recipe to Supplies is refused and names the menus.

**Stock adjust:** search the batch list (ingredient, batch code, kind), then pick a batch, set the counted quantity with a required reason (audited); shows the kind and "No expiry".

**Staff & LINE** (tab "Staff & LINE")
- List of every account with role, LINE status (Not linked / Invite sent until … / Linked on …), search, and "Show inactive". **Add staff** (Staff = LINE sign-in only; Cashier or Manager = username + password, optional PIN), **Edit** (name, role, active, reset password / PIN; the username cannot change once set). Nobody is deleted: untick Active to switch an account off (its open session stops at once).
- **Invite:** makes a one-time link (valid 24 hours, shown once, copy button). The staff member opens it in LINE, sees "This invite is for <name>", taps the button, and their LINE account is linked 1:1 to that staff account and they are signed in; from then on opening any staff page in LINE (for example `https://liff.line.me/<LIFF id>/liff/orders`) signs them in by itself, no new invite needed (the session lasts about 12 hours, then the same link signs in again). If the invite page cannot sign in it shows a plain message with a short technical line to read out to the admin. **Unlink** (wrong person, lost phone) or **Cancel invite** removes it. A LINE account can belong to only one staff member, and an account that already has LINE linked cannot be invited again until it is unlinked.
- Owner and Admin accounts are shown read-only. An Admin manages Staff and Cashier accounts; only the Owner can create or edit Managers.

Every create / update / delete here writes an audit log entry.

## 7. Owner dashboard (`/dashboard`)

- Today's sales, number of paid orders, and a comparison with the same day last week (sales counted by paid time on the Bangkok day, VOID excluded).
- **Works on a phone:** the menu becomes a bar on top and the cards stack in one column, no sideways scrolling.
- **Backup status:** when the daily database backup last succeeded, with a red bar when it is overdue (see section 4).
- **Look back at earlier days:** a day picker (previous / next arrows, a date box and a Today button) shows the numbers of any past day: sales, orders, payment mix with the delivery platforms, top pizzas, staff on shift and the log of that day. A past day is read-only: stock alerts and the Void list show only for today.
- **Export CSV:** "Export Daily CSV" for the chosen day, and "Export a date range" (from / to date, up to 366 days, with a Date column). One row per order with every status; open in Excel or Google Sheets.
- **Split pay in the numbers:** each part counts in sales on the day it was paid and under its own method (a card part under Card, a cash part under Cash), so a bill paid in parts over two days is split between them. The CSV Method column says SPLIT and the last column **Split pay** lists the parts of that order (e.g. "CARD 535.00; CASH 840.00").
- **Payment mix** chart with a table (Cash / PromptPay / Card / Delivery); under Delivery the table lists each platform (Grab / LINE MAN / ShopeeFood) with its orders and amount, plus "Not recorded" for older Delivery orders.
- **Top pizzas** (Half & Half credits half a pizza and half the revenue to each flavour; slices count by their portion factor).
- **Stock alerts:** low stock and expiring batches, with the item kind.
- **Attendance** for today's shifts and a recent **audit feed**.
- **CSV export** of the day's orders (last column: delivery platform).

## 8. Staff and shifts

- **`/schedule` (manager):** weekly shift grid, duty tags, assign the HeadShift, add / edit / delete shifts, clock-in verification status, **payroll CSV** export.
- **The counter (POS) login is not on the schedule:** the shared Cashier account used on the iPad is a system login, not a person. It does not appear in the weekly grid, cannot be given a shift (the API answers "A counter (POS) account is not a person…"), and is left out of the payroll CSV and the Dashboard's "staff on shift" numbers. A real person who works the counter is a **Staff** account (signs in with LINE) rostered with the duty **Cashier**.
- **Who is signed in:** every staff page (`/liff/orders`, `/liff/clock-in`, `/liff/stock`) shows the person's name and role in a strip under the header, so a staff member who opens the app from LINE can see which account it is.
- **`/liff/clock-in` (staff):** today's shift card, Clock In / Clock Out. A late clock-in is flagged (10 minutes grace). Unless the staff member is the HeadShift, the clock-in waits as PENDING for approval.
- **HeadShift approvals:** the HeadShift sees pending clock-ins and Confirms or Rejects them (checked against the `shifts` table). A Flex message to the HeadShift is sent through LINE when a token is configured; otherwise it is logged to the console.

## 9. Platform

- **Page switching from the POS:** managers and owners see a slim icon rail on the left of the POS (Dashboard, Schedule, Menu/Stock, Admin as their role allows, and POS) so they can go to another page without the Back button; cashiers see no rail.
- **Sign out on every screen:** a labelled button in the POS header, at the bottom of the desktop sidebar (Dashboard / Schedule / Menu & Stock / Admin; an icon in the top bar on a phone) and an icon button in the staff mobile header (`/liff/*`). It clears the session cookie and also empties the browser's leftover cart and live order list so the next person on a shared device does not inherit them; the POS asks for confirmation if the cart has unsent items. On `/liff/*` the next visit signs in again automatically (LINE identity, or the demo mock staff).
- **Login:** username + password or PIN; JWT in an HttpOnly cookie; LINE LIFF ID-token exchange (or the mock) for staff.
- **Realtime:** server-sent events; the screens resync after a reconnect.
- **Timezone:** stored in UTC, calculated in Asia/Bangkok.
- **iPad / touch behaviour:** the POS page itself never scrolls on iPad-sized screens (header fixed, menu scrolls on its own, cart and pay button stay in view); every dialog and the orders drawer freezes the page behind it; touch targets are at least 48 px on `/pos` and `/liff/*`.
- **Search:** one search box component on the POS menu grid and the Menu & Stock menu, ingredient and stock-batch lists (every word must match, Thai works).
- **Deploy:** Railway, one web service (Express serves the built Vue app) + PostgreSQL; pre-deploy runs the migrations; health check at `/api/health`.
- **Database:** PostgreSQL via Prisma 6, 14 tables, 13 migrations; idempotent demo seed (not run in production). Production: PostgreSQL 18 on Railway, reachable only from the web service's own project.
- **Daily backup:** every day at 04:00 Bangkok, tested by a restore, copies kept 30 days plus one a month for a year (`ops/db-backup/README.md`). Menu photos are not in it.
- **Catalogue sync script** (`server/prisma/catalog-sync.ts`): export a catalogue, `sync` (additive) or one-off `replace` another database; dry run by default.

## 10. Not built yet (planned)

- **Receipt printing: built and live** (section 2; the Print Bridge runs on the kitchen Android phone). Still open: the abbreviated tax invoice with a running document number (postponed until the company's documents and the accountant's answers are ready), which of the two printers prints which slip, a printer status check (paper out is not detected).

- Multi-duty shifts. (Staff sign-in through a LINE Login channel + LIFF app is live since 2026-12-15, see `DEPLOY.md`; account linking by invite link works.) The kitchen LINE message (section 3) is **paused** (`LINE_KITCHEN_PUSH`, free plan limit); it comes back with the LINE Official Account project (`docs/LINE-NOTIFY-PLAN.md`).
- Automatic production batches for Prep items (consume Raw, create a Prep batch with its own expiry).
- Packaging (boxes) auto-deducted per order and size.
- Web Push for alerts with the app closed (outside LINE).
- Technical upkeep (deferred): upgrade Prisma v6 -> v7 as a separate, rehearsed task after go-live (see `Claude.md`, Roadmap).

## 11. Out of scope

Delivery-platform integrations (automatic orders from Grab / LINE MAN / ShopeeFood, commission or fee tracking; only the platform name is recorded by hand), receipt OCR, customer-facing order tracking or marketing broadcasts, full tax invoices / accounting, custom low-level printer drivers (receipt printing itself is planned, see section 10). LINE LIFF sign-in and invite linking have been tried with real LINE on a computer, and the POS is used on a real iPad; other flows have not been walked through on physical devices. There are no automated tests.
