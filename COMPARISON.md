# Gap analysis against the main ERPs

Compared with SAP S/4HANA, Microsoft Dynamics 365, Oracle NetSuite, Odoo and ERPNext. This project is an MVP of six modules. It is not a replacement for any of them. The point of this list is to be honest about the distance.

| Area | Big ERPs have | This project | Status |
|---|---|---|---|
| Sales returns / credit notes | Yes | Return documents, restock, credit note, revenue and cost reversal | Closed in this round |
| Weekly / monthly reports | Yes | Periodic report from the journal (sales, returns, COGS, purchases, payroll, adjustments, net profit) | Closed |
| Stock adjustments hit the ledger | Yes | Adjustments post to a shrinkage account (found by the load test: the ledger drifted by about 7.5k SAR before) | Closed |
| Demo reset | n/a | `POST /api/admin/reset` (admin) and `POST /api/admin/clock` | Closed |
| Role-based access | Fine-grained, per document and field | Role per module, admin sees all | Partial: no field level rules |
| Audit trail | Every change logged | `core_audit`: one row per changed field (old, new, user, time) for every create/update/delete through the generic CRUD and status changes; admin-only screen. Direct SQL inside module code that bypasses `patchRecord` (seed data, ledger inserts) is not logged | Closed (with that limit) |
| Partial payments | Yes | Invoices are paid in full only | Gap (feasible) |
| Multi-currency | Yes | SAR only, 15% VAT | Gap |
| Multi-warehouse, lots, serials | Yes | Warehouses, stock per warehouse, transfers (paired ledger moves, no accounting effect), per-warehouse negative check; sales take stock from the default warehouse first. No lots or serials; one average cost per product across warehouses | Partial |
| Approval workflows | Yes | Leave approve/reject, plus purchase orders of 10,000 SAR or more need approve/reject by admin or accountant before they can be ordered. Fixed rule, no configurable multi-step chains | Partial |
| Document printing / PDF / ZATCA e-invoicing | Yes | Printable Arabic invoice (browser print / save as PDF) with a ZATCA Phase 1 style QR (TLV, base64) using a demo VAT number. No Phase 2: no signed XML, no clearance or reporting to the ZATCA platform | Partial (Phase 1 QR only) |
| Manufacturing, projects, POS, e-commerce | Yes | Not in scope | Gap |
| Reporting designer, dashboards with charts | Yes | Fixed reports, KPI cards | Gap |
| Email, attachments, notes on records | Yes | None | Gap |
| Import / export (CSV) | Yes | None | Gap (feasible) |
| Scale | Millions of rows, many tenants | One demo database in one Durable Object | Not designed for it |

Known approximations: returns restock at the current average cost, not the original sale cost; average cost is rounded to 0.01, so stock value and the ledger can differ by a few riyals over hundreds of operations (the load test measured -2.87 SAR over 800 operations).

## Update: AI receipts, approval rules, invoice lines
- AI receipt capture with mandatory human review: done (see README for measured accuracy).
- Configurable approval thresholds (data table): done. Invoice lines + QR (Phase 1): done.
- Still open: multi-currency, dashboard polish, ZATCA Phase 2.
