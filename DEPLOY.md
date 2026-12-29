# Deploying to Railway (checklist)

One web service (Express serves the built Vue app) + one Railway PostgreSQL. **Deployed:** Railway auto-deploys every push to `main` (Git Deploy) and runs the pre-deploy migration below. Status and data rules are in `Claude.md` section 0; the feature list is in `Function.md`.

Railway's `railway.json` "Config as Code" is deprecated for new services, so these are **Dashboard settings**.

## Service settings

| Setting | Value |
| --- | --- |
| Build command | `npm run build` (runs `prisma generate`, `tsc` for `server/`, `vue-tsc` + `vite build` for `client/`) |
| Pre-deploy command | `npm run migrate:deploy` (= `cd server && npx prisma migrate deploy`) |
| Start command | `npm run start` (= `node server/dist/index.js`) |
| Healthcheck path | `/api/health` |

Do **not** run `prisma migrate dev` in production, and do not use a bare `npx prisma` from the repo root: it would fetch the
latest Prisma (v7) instead of the pinned v6 in `server/`.

`npm install` at the root triggers `postinstall`, which installs `server/` and `client/` **with** devDependencies
(the build needs `tsc`, `prisma`, `vite`), even if `NODE_ENV=production` is set.

## Environment variables (service)

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` (Railway internal URL, `postgres.railway.internal`). Since 2026-12-30 the database is in the web service's own project and has **no public address**. Before that it was in another project and was reached through the public proxy, which made every query slow. For a one-off job from a computer, create a TCP proxy on the Postgres service (`railway tcp-proxy create --port 5432`) and delete it afterwards. How the move was done: `ops/db-move/README.md`. |
| `JWT_SECRET` | New random string, 32+ chars. The server refuses to start in production with a shorter one. |
| `NODE_ENV` | `production` |
| `APP_URL` | The public `https://…` URL of the service |
| `LIFF_MOCK` | `false` for real users. `true` lets anyone sign in as demo staff without LINE. |
| `VITE_LIFF_MOCK` | `false` for real users. Read at **build** time, so redeploy after changing it. |
| `VITE_LINE_LIFF_ID` | Your LIFF ID (also used by the server to derive the LINE Login channel id) |
| `LINE_CHANNEL_ACCESS_TOKEN`, `LINE_CHANNEL_SECRET` | Optional. If the access token is unset, LINE messages (kitchen new-order text, clock-in approval) are printed to the server log, not sent. |
| `REJECT_REQUIRES_CLOCK_IN` | Optional, default off. Set `true` to let only kitchen staff who are clocked in today reject an order (managers and owners are exempt). Off for now because shifts are not used yet. Turning it on needs no code change, only a restart. |
| `LINE_KITCHEN_PUSH` | Optional, default **off (paused)**. `true` sends the LINE text to the kitchen for every new order. Paused on 2026-12-15 because the free LINE plan allows only 300 messages a month; it will be reworked with the LINE Official Account project. Turning it on needs no code change, only a restart. Staff sign-in and account linking through LIFF do not depend on it. |
| `PRINTER_HOST`, `PRINTER_PORT` | **Leave empty on Railway.** Only for a server running inside the shop network (prints kitchen tickets and receipts over raw TCP, default port 9100). Railway cannot reach a printer in the shop; a Print Bridge is planned for that. |
| `PRINT_BRIDGE_TOKEN` | Optional. Secret (24+ characters) shared with the Print Bridge program in the shop; set = production prints through the bridge. Never paste it into chat or git. |
| `RECEIPT_SHOP_NAME`, `RECEIPT_ADDRESS`, `RECEIPT_TAX_ID`, `RECEIPT_BRANCH` | Receipt header (address lines separated by `\|`, branch default `Head Office`). Keep the real values in the server's env only, never in git. |
| `RECEIPT_TEST_BANNER` | Default on: every receipt says "TEST PRINT - NOT A TAX INVOICE". Set `false` only after the Revenue Department has approved the POS for abbreviated tax invoices. |
| `PHOTO_S3_ENDPOINT`, `PHOTO_S3_BUCKET`, `PHOTO_S3_REGION`, `PHOTO_S3_ACCESS_KEY_ID`, `PHOTO_S3_SECRET_ACCESS_KEY` | Menu photo uploads: references to the bucket, e.g. `${{menu-photos.ENDPOINT}}`, `.BUCKET`, `.REGION`, `.ACCESS_KEY_ID`, `.SECRET_ACCESS_KEY`. Unset = uploads answer 503, everything else works. |
| `LINE_BATCH_SECONDS` | Optional, default `60`. Orders that arrive within this many seconds of the last kitchen LINE message are merged into one message (`0` = send every order separately). |

## Before the first real use

1. **Use a separate production database.** The demo seed and all test data (voided test orders, audit rows, a few stock
   movements) live in whichever database `server/.env` points to.
2. Seed users have the password `cowabunga123` (PIN `1234`). Change them, or do not run the seed against production. Real staff are added in **Admin > Staff & LINE** (create the account, tap **Invite**, send the one-time link; the person opens it in LINE and taps the button to link their LINE). Deactivate the demo staff there once real ones exist.
3. The seed is only needed for demo data: `cd server && npx prisma db seed` (idempotent, never overwrites existing rows). It is not run on Railway. To copy a catalogue (menus, sizes, add-ons, ingredient kinds) from another database use `server/prisma/catalog-sync.ts` (`sync` is additive, `replace` is a one-off overwrite; both dry-run by default), see `Claude.md`.
4. Menu photos: `/menu-stock` → Edit details → Choose photo → Save (needs the `PHOTO_S3_*` variables). A pasted https link or a file in `client/public/images/menu/` also works.
5. LINE LIFF settings that matter (found while linking staff on 2026-12-15): the LIFF app's **Endpoint URL** is exactly the site root (`https://<your service>.up.railway.app/`, same host, https), the **LINE Login channel is Published** (roles do not matter once it is), the LIFF app has the **openid** scope, and `VITE_LINE_LIFF_ID` is the full LIFF id (changing it needs a redeploy because it is read at build time). Staff open `https://liff.line.me/<LIFF id>/liff/orders` inside LINE every time (after the one-time invite); never use the plain site address for staff, and never paste an invite link into chat.
6. LINE (staff screens): you only need a **LINE Login channel with a LIFF app** for staff sign-in and linking; the Messaging API / Official Account is NOT needed while the kitchen message is paused (it is only used for the HeadShift clock-in approval message, optional). Set the LIFF app's **Endpoint URL to the site root** `https://<your-domain>` (not a `/liff/...` page). The messages the server sends contain `https://liff.line.me/<LIFF id>/liff/orders`, and LINE appends that path to the endpoint URL. Check on a real phone that the link opens the kitchen page inside LINE.

## Print Bridge (receipts and kitchen tickets in production)

1. On the shop computer (for now the shop Mac) copy `bridge/.env.example` to `bridge/.env` and fill it in: the site address, `PRINTER_HOST=192.168.1.242`, and a new token (`node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`).
2. In Railway Variables set `PRINT_BRIDGE_TOKEN` to the same token and the receipt header variables (`RECEIPT_SHOP_NAME`, `RECEIPT_ADDRESS`, `RECEIPT_TAX_ID`); Railway redeploys. Do NOT set `PRINTER_HOST` on Railway.
3. On the shop computer run `caffeinate -is npm run bridge` from the repo (Mac; elsewhere `npm run bridge`). It logs `connected to …` and every printed slip. Keep it running and the computer awake; when it is off, slips are skipped and the shop keeps working.
4. The POS shows the **Receipts** button while the bridge is connected.

**Since 2026-12-27 the bridge runs on the kitchen's always-on Android phone** (Xiaomi Redmi 14C, Termux, bridge name `kitchen-phone`, starts by itself after a restart): setup, Xiaomi settings and daily use are in `bridge/termux/README.md`. The Mac is only a stand-in: never run both at once (the newest connection takes the jobs). Railway cuts the bridge stream every 15 minutes; it reconnects within 2 s by itself.

## Custom domain (not set up)

Railway does not sell domains or host DNS; it only attaches one (web service > Settings > Networking > Custom Domain). It shows a CNAME (sometimes also a TXT) to create at the domain's DNS provider and issues the HTTPS certificate itself. A bare apex domain needs CNAME flattening / ALIAS (e.g. Cloudflare DNS); a subdomain is simplest. With the Cloudflare proxy on, use SSL mode Full (never Flexible). The `.up.railway.app` address keeps working alongside.

Decision 2026-12-27: a custom domain is planned only for the shop's official website (SEO). The POS / staff system stays on the Railway address. If the system itself ever moves to a custom domain, also change `APP_URL`, the LIFF Endpoint URL in LINE Developers and the bookmarks on the iPad and the kitchen phone. `cowabunga.app` currently has no DNS records (checked 2026-12-27).

## After each deploy

(The 2026-12-30 deploys have no new migration: the log says "No pending migrations to apply". The daily backup job `db-backup` is not updated by a push, see `ops/db-backup/README.md`.)

Check the Railway deploy log shows `Applying migration` for any new migration (latest: `20261223100000_add_split_payments`: adds the value `SPLIT` to the payment method type and two new tables `payments` and `payment_items` for Split pay; nothing existing is changed. Before it: `20261218100000_add_bill_order_link`) and open `/version.json` on the site: its suffix is the commit that is live.

Screens that stayed open (a tablet on the POS or the kitchen page) keep running the old version. Each build writes `dist/version.json`; open pages check it every minute and show a yellow **"A new version is ready. Update now"** banner. Tap it (when no order is half made) to load the new version. `index.html` and `version.json` are never cached; the hashed files under `/assets` are cached for an hour, which is safe because their names change with every build.

## Local production smoke test

```bash
npm run build
NODE_ENV=production PORT=3100 node server/dist/index.js   # then open http://localhost:3100
```
