# FishTrack — fishing business manager (web app)

A web application to run a fishing boat business: trips, catches sold per kg, every expense (diesel, ice, cold boxes, food, repairs…), bill photos read automatically, partner capital, crew profit shares, and settlement statements.

It is built as a web app first, with a JSON API that a mobile app can use later.

- **Backend:** Node.js 22 with the built-in `node:sqlite` database. **No npm packages are needed to run it.**
- **Frontend:** plain HTML, CSS and JavaScript (no build step). Works on phones and desktops.
- **Data:** one SQLite file plus an uploads folder, both on your own server.

---

## Features

### 1. Boats, trips and catches
- Boats with registration, engine power and hold capacity.
- Trips: departure, return, fishing ground, status (planned / at sea / returned / cancelled), crew on board.
- Catches per trip: species, grade/size, weight in kg, price per kg, buyer. Amount = weight × price per kg, calculated automatically.
- Trip page shows fish caught, revenue, expenses and profit for that trip.
- Buyers (markets, wholesalers) with contacts.

### 2. Expenses and bills
- Categories: diesel/fuel, ice, cold box & cold storage, food for crew, crew wages and advances, bait and hooks, engine oil, repairs, spare parts, licences and permits, port fees, insurance, transport, other.
- Each expense records vendor, description, quantity and unit (for example 300 litre, 40 kg of ice), amount, boat and trip.
- **Scan a bill:** take a photo (on a phone, the camera opens directly) or upload a JPG, PNG, WEBP or PDF. The app reads the text in the browser, fills in amount, date, vendor, category and quantity, and attaches the bill. You check the fields and save. Nothing is saved until you press Save.
- Bills are stored securely and can be opened from any expense.
- Equipment and cold boxes with cost, purchase date, boat and status (in service / under repair / retired).

### 3. Partners and profit sharing
- Partners with the capital each one put in. Shares are calculated from those amounts. With capitals of 50, 25 and 25 the shares are 50%, 25% and 25%.
- Profit settlement for any period:
  1. **Revenue** = catches from trips returned in the period.
  2. **Expenses** = all expenses dated in the period.
  3. **Net profit** = revenue − expenses.
  4. The net profit is split by the **profit rules**. The default is **10% reserve, 65% owners/partners pool, 25% employee pool**.
  5. The owners/partners pool is split across partners by capital (50/25/25 in your case).
  6. The employee pool is split across crew by **profit-share units** (for example captain 2, each fisherman 1).
- A **loss is carried forward** and recovered before any profit is paid out in later periods.
- Saving a settlement freezes it. Periods cannot overlap, so no money is counted twice.
- Settlement pages can be downloaded as CSV for each partner's statement.

### 4. Dashboard and reports
- Dashboard for any month: revenue, expenses, net profit, kg caught, trips at sea, bills not yet linked to an expense.
- Six-month trend chart, expenses by category, catch by species, recent trips, boats currently out.
- Reports: profit by boat, catch and average price by species, for any date range.
- CSV export for expenses, catches, trips and every master list (opens in Excel or Google Sheets, with formula-injection protection).

### 5. Crew and users
- Crew list with role, daily wage and profit-share units.
- Users with three roles:
  - **Admin:** everything, including users, profit rules, settlements and deletions.
  - **Manager:** enters trips, catches, expenses and bills.
  - **Viewer:** read-only, for example a partner who wants to see reports and settlements.
- Password changes, a 15-minute sign-in block after 10 failed attempts, and an audit log of changes stored in the database.

### 6. Safety and reliability
- Passwords hashed with scrypt. Sessions are stored on the server and expire after 7 days.
- Protection against cross-site request forgery, uploads checked by file content (not just the file name), security headers (Content Security Policy, no framing), and no direct file access outside the app.
- Money is stored as whole paise and grams, so totals and shares always add up exactly.
- Validation on every field with clear error messages.

---

## Quick start

Requirements: **Node.js 22.13 or newer**. Nothing else.

```bash
cd fishtrack

# Optional: create demo data (owner@example.com / demo-password-123)
npm run seed

# Start the app
npm start
```

Open http://127.0.0.1:3000 in a browser.

On a brand-new install the first screen asks you to create the owner (admin) account. If you ran `npm run seed`, sign in with the demo account and change its password on the Account page.

### Configuration (environment variables)

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `HOST` | `127.0.0.1` | Use `0.0.0.0` to accept connections from other computers or phones on your network |
| `DATA_DIR` | `./data` | Where the database and bill files are kept |
| `COOKIE_SECURE` | unset | Set to `1` when served over HTTPS (recommended in production) |

Example for a server with HTTPS in front of it:

```bash
HOST=0.0.0.0 PORT=3000 COOKIE_SECURE=1 DATA_DIR=/var/lib/fishtrack npm start
```

### Backups
Copy the whole `DATA_DIR` folder (it holds `fishtrack.db` and the `uploads` folder). With the app stopped, that is a complete backup.

---

## How the profit rules are set up

Go to **Profit rules & currency** (admin only). The three pools must add up to exactly 100%.

Your brief listed 65% for owners and 25% for employees, which adds up to 90%. The default in this app uses the missing **10% as a reserve** for repairs and bad seasons. Change it on that page if you want a different split.

Example for a period with revenue ₹1,00,000 and expenses ₹40,000:

| Item | Amount |
|---|---|
| Net profit | ₹60,000 |
| Reserve (10%) | ₹6,000 |
| Owners & partners pool (65%) | ₹39,000 |
| → Owner, 50% of capital | ₹19,500 |
| → Mother, 25% of capital | ₹9,750 |
| → Second partner, 25% of capital | ₹9,750 |
| Employee pool (25%) | ₹15,000 |
| → Captain (2 units of 4) | ₹7,500 |
| → Each fisherman (1 unit of 4) | ₹3,750 |

Daily wages (for example ₹800 per day) are entered as **crew wage expenses**. The profit share is separate from wages.

---

## Project layout

```
fishtrack/
├── src/                     Backend (Node.js, no dependencies)
│   ├── server.js            Starts the HTTP server
│   ├── app.js               Router, security headers, login check, static files
│   ├── routes.js            All API endpoints
│   ├── resources.js         Field definitions for boats, partners, trips, catches, expenses…
│   ├── crud.js              Generic validation, create, update, delete, CSV
│   ├── reports.js           Settlements, dashboard, boat and species reports
│   ├── finance.js           Money maths: rounding, allocation, profit split (pure functions)
│   ├── auth.js              Password hashing, sessions, login rate limit
│   ├── db.js                Database schema and helpers
│   └── http.js              JSON helpers, body reading, error mapping
├── public/                  Frontend (no build step)
│   ├── index.html
│   ├── css/styles.css
│   └── js/
│       ├── app.js           Sign-in screen, navigation shell
│       ├── pages.js         Every screen
│       ├── forms.js         Generic forms and the bill-scanning panel
│       ├── receipt-parser.js  Turns bill text into amount, date, vendor, category
│       ├── ocr.js           Loads the OCR engine in the browser
│       ├── router.js, api.js, ui.js
├── scripts/seed-demo.js     Demo data
├── test/                    Automated tests
└── data/                    Created at runtime (database and uploads). Not committed.
```

### Tests

```bash
npm test
```

36 tests cover:
- Profit split maths (exact to the paise, losses, carry-forward, missing partners or crew).
- Every API endpoint's happy path and its error cases.
- Access control (viewers cannot change data; CSRF header required).
- Bill upload checks (only real image or PDF content is accepted).
- CSV export safety.
- Bill-text parsing on sample diesel, ice and food bills.

---

## API overview

All endpoints are under `/api` and return JSON. Changing requests must send the header `X-Requested-With: fishtrack`. This is the basis for a future mobile app.

| Area | Endpoints |
|---|---|
| Auth | `GET /api/auth/status`, `POST /api/auth/setup`, `POST /api/auth/login`, `POST /api/auth/logout`, `POST /api/auth/change-password` |
| Masters & records | `/api/boats`, `/api/partners`, `/api/employees`, `/api/buyers`, `/api/equipment`, `/api/trips`, `/api/catches`, `/api/expenses` (list, get, create, update, delete) |
| Bills | `POST /api/receipts`, `GET /api/receipts/:id/file`, `PATCH /api/receipts/:id` |
| Money | `GET /api/dashboard`, `GET /api/reports/boats`, `GET /api/reports/species`, `GET /api/settlements/preview`, `POST /api/settlements`, `GET /api/settlements/:id`, `GET /api/settlements/:id/statement.csv` |
| Export | `GET /api/export/:name` (CSV) |
| Admin | `/api/users`, `PUT /api/settings` |

---

## Known limits and next steps

- **Bill reading** uses the Tesseract OCR engine, which downloads from a CDN the first time someone scans a bill. It needs an internet connection then. Results vary with photo quality, so the app always asks you to check the fields. PDFs are stored but not read automatically. Photos of the bill work best when flat, well lit and sharp.
- **Currency** defaults to INR. Change it on the Profit rules page.
- **Dates** are read day-first (DD/MM/YYYY) when ambiguous.
- **Multi-boat expenses** are linked to one boat, or to a trip (which sets the boat). Costs shared by several boats need to be split by hand for now.
- **Partner logins** can see everything as a viewer. Limiting a partner to their own statement is a planned change.
- **Deleting a settlement** is not offered. Saved settlements are a permanent record. Corrections are made as a new period.

Planned next steps:
1. **Mobile app** on top of the same API (camera capture, offline entry that syncs later).
2. **Partner portal** showing each partner's statements and capital.
3. **Stock tracking** for ice, bait and fish sold, with reorder alerts.
4. **Notifications** by SMS or WhatsApp when a trip returns or a settlement is saved.
5. **GST invoices** for sales to registered buyers.
6. **Automatic backups** to cloud storage.

## Licence

Private project. All rights reserved.
