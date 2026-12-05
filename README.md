# Modular ERP (MVP)

A modular-monolith ERP with a Flutter web front end. Six modules: **CRM, Sales, Purchasing, Inventory, Accounting, HR**.
This is a working MVP built to show the architecture and the cross-module flows. It is not a replacement for SAP or Odoo.
All data is demo data.

## Demo
[Watch the demo video](docs/erp-demo.mp4) (silent screen recording of the Arabic RTL web app, about 4 minutes, 2.7 MB). Everything shown is demo data. The app is a working MVP, not a production ERP.

| Dashboard | Stock transfer between warehouses |
|---|---|
| ![Dashboard](docs/screenshots/dashboard.png) | ![Stock transfer](docs/screenshots/stock-transfer.png) |
| **AI purchase-receipt scan, editable review** | **Foreign-currency invoice** |
| ![AI receipt review](docs/screenshots/ai-receipt-review.png) | ![Multi-currency](docs/screenshots/multi-currency.png) |

Not covered by the demo or the app: ZATCA Phase 2 e-invoicing and FX revaluation. The AI receipt reader is a demo and can misread digits and Arabic item names, so its output must always be reviewed.

## Scope (honest)
Included: customers/leads and deals, sales orders, purchase orders, stock with weighted-average cost, invoices and vendor bills,
double-entry journal, trial balance / P&L / balance sheet, employees, leave requests, payroll run, roles per module, Arabic RTL + English.
Included in round 4: per-field audit log (admin screen), multiple warehouses with transfers, purchase-order approval above 10,000 SAR, printable invoice with a ZATCA Phase 1 style QR (not Phase 2).
Included since: multi-currency documents (rates table, converted once at the document's rate and posted in SAR).
Not included: FX revaluation of open balances, ZATCA Phase 2 e-invoicing (signed XML, clearance), manufacturing, lots/serials, production-grade money handling (amounts are rounded decimals, not integer halalas), SQLite is single-node.

## Architecture
```
backend/
  packages/contracts   the ONLY thing modules share: service interfaces + domain events (types only)
  packages/core        db, event bus (outbox + retry), router, auth, schema-driven CRUD, doc pricing/VAT
  modules/<name>       crm, hr, accounting, inventory, sales, purchasing (own tables, routes, handlers, seed)
  apps/server          the only file that knows every module
frontend/
  packages/app_core    API client, state, i18n, theme, generic list/detail/form screens, shell
  packages/feature_*   accounting (reports), hr (payroll), inventory (stock adjust). Depend only on app_core
  lib/main.dart        registers the features
```
Rules (checked by `npm run lint:boundaries`): a module imports only `@erp/core` and `@erp/contracts`, never another module.
Tables are prefixed per module (`sal_`, `pur_`, `inv_`, `acc_`, `crm_`, `hr_`) and other modules never query them: they use a service contract
(synchronous reads like `InventoryApi.available`) or an event (side effects).

### Reuse
A module declares **resources** (fields, labels in en/ar, enums, references, line items, actions). From that one declaration the core creates the table,
the CRUD API, validation, the `/api/meta` schema, and the Flutter list/detail/form screens. CRM, Sales and Purchasing have no Flutter code.
Sales and purchasing share the same document pricing helper (`priceDocument`) and line editor.

### How modules connect
| Event | Producer | Consumers |
|---|---|---|
| `sales.order.confirmed` | sales | inventory (deduct stock, emits `inventory.stock.deducted`), accounting (invoice + journal) |
| `inventory.stock.deducted` | inventory | accounting (cost of goods entry) |
| `accounting.invoice.paid` | accounting | sales (order becomes paid) |
| `purchasing.order.received` | purchasing | inventory (stock in, average cost), accounting (vendor bill + journal) |
| `hr.payroll.run` | hr | accounting (salary expense) |
| `crm.customer.created` | crm | (open for other modules) |

Events are written to an outbox table in the same transaction as the change, delivered after commit, each (event, handler) delivery is recorded,
failed handlers retry (up to 5) without re-running the ones that succeeded. Sales reads customers via `CrmApi` and stock via `InventoryApi`.

### Add a module
1. `modules/<name>/src/index.ts` exporting a `ModuleManifest` (resources, menu, routes, subscriptions, kpis, seed).
2. Add any new service interface or event to `packages/contracts`.
3. Add it to the list in `apps/server/src/main.ts`. The menu and screens appear in the app automatically.

## Run
```bash
cd backend && npm install
npm test                       # end-to-end flow tests
npm run lint:boundaries
DB_FILE=erp.db PORT=3000 npm start   # seeds demo data on first start

cd ../frontend && flutter pub get
flutter run -d chrome --dart-define=API_URL=http://localhost:3000
```
Demo logins (password `demo1234`): admin@, sales@, warehouse@, accountant@, hr@ `demo.local`.

## Live demo (Cloudflare)
`https://erp.alazzamdev.com` runs the same core and modules as one Cloudflare Worker: the API uses a Durable Object with SQLite
(`apps/worker`), the Flutter web build is served as static assets from the same Worker. Deploy: build Flutter with
`--dart-define=API_URL=https://erp.alazzamdev.com`, copy `frontend/build/web` into `backend/apps/worker/public`, run `npx wrangler deploy`.
The storage driver is the only difference between Node (`node:sqlite`) and Cloudflare (`DoDriver`), see `packages/core/src`.

## Database

The live demo runs on a Cloudflare Durable Object with its built-in SQLite database: a real, transactional, server-side SQL database that survives restarts. All SQL goes through a small `Driver` interface (`NodeDriver` for local `node:sqlite`, `DoDriver` for Cloudflare). Cloudflare D1 and free Postgres (Neon, Supabase) are async-only, so moving to them would mean making every module's data access async; the driver interface is where that change would go. See COMPARISON.md.

## Testing

`cd backend && node --test apps/server/test/*.test.ts`

- `flow.test.ts`: 8 focused flow tests.
- `load.test.ts`: about 850 operations through the real handler (purchases, sales, payments, returns, stock adjustments, payroll, a 70-day simulated clock), checked against an independent model: trial balance and balance sheet balance, stock equals the sum of stock moves, weekly and monthly reports equal the model, receivables and payables equal open invoices, no pending events. It also checks every role against every module, and the demo reset.
- Run the same file against a deployed instance: `LIVE_URL=https://erp.alazzamdev.com node --test apps/server/test/load.test.ts` (it resets the demo data).

## Demo admin endpoints

`POST /api/admin/reset` wipes and reseeds the demo data. `POST /api/admin/clock {"date":"2026-10-05"}` moves the business date for simulations (`null` clears it). Both are admin only.

## AI purchase-receipt scanning
Menu "مسح إيصال (ذكاء اصطناعي)": photo -> Workers AI vision (llama-4-scout, free allowance) -> editable review table -> "Check totals" (VAT 15%, recomputed vs printed, mismatches flagged) -> Confirm creates vendor (if new), receipt, vendor bill (account 5200 for non-stock lines, inventory for mapped products) and stock receipt. Nothing is saved before confirm. CSV copy of lines available.
Honest accuracy on one real Saudi supermarket receipt: totals exact, 14/17 line totals exact, Arabic item names NOT read, some digits misread. Always review. Demo only; no ZATCA Phase 2.
