# Cowabunga Bangkok Service (Demo) — UI/UX Design Brief & Stitch Agent Guide

## 1. Role & Objective
You are a Senior Product Designer creating high-craft, operational UI designs for **Cowabunga Bangkok Service**, an all-in-one Pizzeria Management Platform (Demo).
The visual identity **MUST strictly match the existing Cowabunga Bangkok Official Website** ("Hot Slices. Bangkok Nights." — urban, high-contrast dark mode with vibrant Brand Yellow accents), adapted for **speed, legibility, and error prevention** in a fast-paced kitchen and counter environment.

---

## 2. Brand & Visual System (Aligned with Official Website)
- **Theme & Mood:** Urban Street-Energy Dark Mode — matte dark charcoal surfaces, subtle warm gold/olive borders, bold condensed uppercase headlines, and vibrant yellow pill CTAs.
- **Color Palette:**
  - **Canvas / Brand Black:** `#181818` (Main dark background)
  - **Elevated Surface / Card:** `#222222` – `#262626` with subtle `1px` border (`#3A3528` or `#333333`)
  - **Brand Yellow (Primary Accent / CTA):** `#FFD000` (Primary buttons, active tabs, key stat numbers, eyebrow labels — always paired with `#181818` dark text for maximum contrast)
  - **Olive Gold (Primary / Secondary Accent):** `#715C00` / `#786A38` (Subtle badges, active borders, chart accents)
  - **Deep Teal (Tertiary Accent):** `#006B6B` (Secondary data visualization, informational tags)
  - **Text Colors:** Primary `#FAF8F2` (Warm Off-White), Secondary `#A3A3A3` (Muted Gray)
  - **Semantic Status Colors (from Design System):**
    - `Success / Paid / Verified / Open`: Forest Green (`#228B22` / `#22C55E`)
    - `Warning / Expiring Soon / Pending`: Burnt Orange (`#E65100` / `#F97316`)
    - `Danger / Void / Expired / Low Stock`: Deep Crimson Red (`#C62828` / `#EF4444`)
- **Typography:**
  - **Display / Headings:** Bold, impactful uppercase sans-serif (e.g., `Oswald` / `Anton` / `Prompt Bold` for Thai) for section titles and KPI numbers.
  - **Body / UI:** Clean geometric sans-serif (`Inter` paired with `IBM Plex Sans Thai`). Use `tabular-nums` for all prices, stock counts, and timestamps.
  - **Eyebrow Labels:** Small uppercase tracking-wide labels in Brand Yellow (`#FFD000`) above major headers.
- **Component Style:**
  - **Buttons:** Pill-shaped (`rounded-full`). Primary = Solid `#FFD000` with `#181818` bold text. Secondary = Transparent/Dark with `1px` `#4A4535` border and `#FAF8F2` text.
  - **Badges:** Compact pill badges (`rounded-full`) for statuses (e.g., green `VERIFIED`, yellow `HEADSHIFT`, orange `EXPIRING SOON`, red `VOID`).
  - **Touch Targets:** Minimum **48×48px** on iPad (`/pos`) and Mobile (`/liff/*`).

---

## 3. Target Devices & Screen Blueprint

### A. Cashier POS (`/pos`) — **iPad Landscape-First (`1024×768` / `1180×820`)**
*Goal: Fast, low-glare dark-mode checkout inspired by Wongnai POS, styled in Cowabunga Bangkok's signature black-and-yellow look.*
- **Layout:** 2-column split screen on `#181818` canvas:
  - **Left (65%):** Pill category tabs (active tab in `#FFD000` with black text) + Menu grid with dark `#222222` cards, rich pizza photography, bold white titles, and `#FFD000` prices.
  - **Right (35%):** Active Order Cart panel (`#222222`) with item list, `+/-` steppers, order note input, bold total in `#FFD000`, Payment Method selector (`Cash`, `PromptPay`, `Card`), and pill CTA buttons: **"Confirm & Send to Kitchen"** (Solid Yellow) + **"Send (Pay Later)"** (Outlined).
- **Active Orders Drawer/Tab:** Shows current shift orders with clear `Order Status` (`NEW`, `PREPARING`, `READY`) and `Payment Status` (`PAID`, `UNPAID`) badges.
- **UX Guardrail:** **DO NOT** include Delete Transaction, Edit Report, or Price Override buttons on this screen.

### B. Staff Operations (`/liff/*`) — **Mobile Portrait-First (`390×844`, LINE LIFF)**
*Goal: Thumb-friendly, high-contrast dark-mode screens for kitchen staff.*
1. **Clock-in / Clock-out (`/liff/clock-in`):**
   - Top card (`#222222` with subtle gold border): Yellow eyebrow `TODAY'S SHIFT`, shift time, assigned **Duty** (e.g., *Dough / Oven / Counter*), and today's **HeadShift** name.
   - Large full-width pill CTA button in `#FFD000`: **"CLOCK IN"** / **"CLOCK OUT"** with live server clock (`Asia/Bangkok`).
   - Status pill showing `Pending HeadShift Approval` (Orange) or `Verified` (Green).
   - *HeadShift View:* Dedicated "Pending Approvals" card listing staff waiting for confirmation with `Approve` (Green) and `Reject` (Red) pill buttons.
2. **Stock & Shelf Life (`/liff/stock`):**
   - Segmented pill toggle: **"Stock In (รับของเข้า)"** vs **"Stock Out / Waste (เบิก/ทิ้ง)"**.
   - Searchable dark input for ingredient, large numeric stepper + unit, **Expiry Date** picker (for Stock In), and Reason dropdown (for Waste).
   - Bottom section: "Expiring Soon" alert cards with Orange/Red left accent borders.

### C. Owner & Manager Dashboard (`/dashboard`) — **Desktop-First (`1440×900`, Responsive)**
*Goal: Executive dark-mode command center matching the sleek vibe of the official site.*
- **Top KPI Row (4 Dark Cards with `#FFD000` big stat numbers):** Today's Total Sales (THB), Total Orders, Low Stock / Expiring Items Count, Active Staff On-Shift (Verified vs Scheduled).
- **Main Grid:**
  - **Left:** Sales Breakdown Chart (using Brand Yellow `#FFD000`, Deep Teal `#006B6B`, and Olive Gold `#786A38` for Cash / PromptPay / Card) + Top 5 Selling Pizzas list.
  - **Right:** **Inventory Health Panel** (Expiring in 2–3 days & Low Stock) + **Security & Audit Feed** (recent `VOID` orders and manual stock adjustments with actor & reason).
- **Schedule Management (`/dashboard/schedule`):** Weekly dark calendar grid showing staff shifts, duty tags, a Brand Yellow `HEADSHIFT` badge, and an outlined pill **"Export Payroll CSV"** button.

### D. Admin Master Data (`/admin`) — **Desktop-First (`1440×900`)**
- Dark-themed tabbed data tables (`#222222` surface, `#333333` dividers) for **Menus**, **Ingredients** (unit, low-stock threshold, default shelf life), and **Recipe / BOM Modal** (mapping 1 Menu item to exact Ingredient quantities for auto-deduction).

---

## 4. Design Deliverables Checklist
When generating screens in Stitch, always include:
1. The **Cowabunga Bangkok** brand identity (dark `#181818` canvas, `#FFD000` pill CTAs, subtle gold/olive borders, bold uppercase display headings).
2. Realistic Thai/English pizzeria sample data (e.g., *Pepperoni 340฿*, *Cowabunga Signature 390฿*, *72H Sourdough Ball*, *Mozzarella Cheese — Expiring in 2 days*).
3. Consistent navigation: Minimal dark header with Cashier/Shift badge for `/pos`, dark sidebar for `/dashboard` & `/admin` (below 768 px a dark menu bar on top instead), and native-feeling dark mobile headers for `/liff/*`.