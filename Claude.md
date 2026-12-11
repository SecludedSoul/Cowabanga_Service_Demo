# AGENTS.md — Cowabunga Bangkok Service (Demo)

> **References:** Read `docs/URS.md` for business flows, `DESIGN_AGENT.md` (or `docs/DESIGN_AGENT.md`) for visual tokens, and `server/prisma/schema.prisma` for the 11-table database schema before implementing any feature. Keep this Demo strictly within scope.

## 0. Current Project Status (Handoff State)

* **Database (DONE):** PostgreSQL on Railway (**Southeast Asia / Singapore**) is live and connected via `server/.env`.
* **Prisma v6 (DONE & LOCKED):** `prisma@6` and `@prisma/client@6` are installed in `server/`. All 11 tables in `server/prisma/schema.prisma` are migrated and seeded (`6` users, `9` menu items, BOM recipes, starter FIFO batches, and today's shifts verified).
* **CRITICAL CONSTRAINTS FOR AGENT:**
  * **DO NOT** upgrade `prisma` or `@prisma/client` to v7.
  * **DO NOT** create `prisma.config.ts` (keep env loading via `.env` and seed via `package.json`).
  * **DO NOT** alter `server/prisma/schema.prisma` unless explicitly requested by the user.
* **Next Immediate Milestone (TODO):** Scaffold Express API in `server/src/` and Vue 3 app in `client/` starting with **Phase 1**.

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
│   │   ├── schema.prisma   # 11-table source of truth (LOCKED)
│   │   └── seed.ts         # Idempotent demo seed (run via tsx)
│   └── src/
│       ├── middleware/     # verifyToken, requireRole, verifyHeadShift
│       ├── routes/         # /api/auth, /api/orders, /api/stock, /api/shifts, /api/dashboard, /api/admin
│       └── services/       # FIFO deduction, SSE broadcaster, LINE Flex helper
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
3. **No Hard Delete on Financial Data:**
   * NEVER `DELETE` rows from `orders` or `order_items`.
   * Cancellations MUST set `paymentStatus = 'VOID'`, require `MANAGER` or `OWNER` role, and insert an `audit_logs` entry (`VOID_ORDER`, `actorId`, `reason`).
4. **Order & Payment State Separation:**
   * `orderStatus`: `NEW` | `PREPARING` | `READY` | `COMPLETED` | `CANCELLED`
   * `paymentStatus`: `UNPAID` | `PAID` | `VOID`
5. **FIFO Stock Deduction:** Confirming an order MUST deduct ingredients from `inventory_batches` (`status = 'ACTIVE'`, ordered by `expiresAt ASC`) inside a `prisma.$transaction`, logging each deduction in `stock_transactions`.
6. **Timezone:** Store UTC timestamps in PostgreSQL; calculate daily sales cutoffs, shift dates, and expiry alerts using `Asia/Bangkok` (`UTC+7`).
7. **LINE LIFF Demo / Mock Mode (`VITE_LIFF_MOCK=true`):**
   * When `VITE_LIFF_MOCK=true`, allow `/liff/*` routes to run in a standard browser without live LINE OA credentials, displaying a subtle dev switcher to toggle between seeded staff (`Beam S. (HeadShift)` and `Top P. (Line Cook)`).
   * If `LINE_CHANNEL_ACCESS_TOKEN` is unset on the server, log outgoing Flex Messages to the console instead of failing the request.

## 7. Phased Implementation Plan

* [ ] **Phase 1 (START HERE):** Express core (`health`, `auth`, `RBAC`, `menus`, `orders` + FIFO deduction + `VOID` + SSE) + Vue 3 scaffold + Login + `/pos` + `/liff/orders` (with Mock LIFF switcher & menu image fallback).
* [ ] **Phase 2:** Shift/Attendance APIs (Dynamic HeadShift check) + Stock In/Waste APIs + `/schedule` + `/liff/clock-in` + `/liff/stock`.
* [ ] **Phase 3:** Admin Master & BOM APIs + Owner Dashboard analytics APIs + `/admin` + `/dashboard` + Railway production build (`client/dist` served by Express).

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