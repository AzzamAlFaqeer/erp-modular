# Modular ERP (MVP)

A modular-monolith ERP with a Flutter web front end. Six modules: **CRM, Sales, Purchasing, Inventory, Accounting, HR**.
This is a working MVP built to show the architecture and the cross-module flows. It is not a replacement for SAP or Odoo.
All data is demo data.

## Scope (honest)
Included: customers/leads and deals, sales orders, purchase orders, stock with weighted-average cost, invoices and vendor bills,
double-entry journal, trial balance / P&L / balance sheet, employees, leave requests, payroll run, roles per module, Arabic RTL + English.
Not included: multi-currency, ZATCA e-invoicing, partial payments, returns/credit notes, manufacturing, warehouses/locations,
audit trail UI, production-grade money handling (amounts are rounded decimals, not integer halalas), SQLite is single-node.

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
