import { HttpError, badRequest, enumOpts, field, getRecord, notFound, patchRecord, round2 } from '@erp/core';
import type { AppContext, ModuleManifest, ResourceDef } from '@erp/core';
import { invoiceHtml } from './print.ts';
import type { AccountingApi, JournalEntryInput } from '@erp/contracts';

/** Account codes used by the automatic postings. One place, so a chart change is one edit. */
const A = { cash: '1000', ar: '1200', inventory: '1300', vatIn: '1400', ap: '2000', vatOut: '2100',
  equity: '3000', revenue: '4000', cogs: '5000', shrink: '5100', purchases: '5200', salaries: '6000' };

const readOnlyLock = () => 'Posted journal entries cannot be changed';

const accounts: ResourceDef = {
  name: 'accounts', table: 'acc_accounts', label: { en: 'Account', ar: 'حساب' }, sort: 'code', searchable: ['code', 'name'],
  fields: [
    field('code', 'string', 'Code', 'الرمز', { required: true, list: true }),
    field('name', 'string', 'Name', 'الاسم', { required: true, list: true }),
    field('type', 'enum', 'Type', 'النوع', { required: true, list: true,
      options: enumOpts(['asset', 'Asset', 'أصول'], ['liability', 'Liability', 'خصوم'], ['equity', 'Equity', 'حقوق ملكية'], ['revenue', 'Revenue', 'إيرادات'], ['expense', 'Expense', 'مصروفات']) }),
  ],
  noDelete: true,
};

const invoices: ResourceDef = {
  name: 'invoices', table: 'acc_invoices', label: { en: 'Invoice / Bill', ar: 'فاتورة' }, searchable: ['number', 'partner_name', 'order_ref'],
  noCreate: true, noDelete: true,
  fields: [
    field('number', 'string', 'Number', 'الرقم', { list: true }),
    field('kind', 'enum', 'Type', 'النوع', { list: true, options: enumOpts(['customer', 'Customer invoice', 'فاتورة عميل'], ['vendor', 'Vendor bill', 'فاتورة مورّد'], ['credit', 'Credit note', 'إشعار دائن']) }),
    field('partner_name', 'string', 'Partner', 'الطرف', { list: true }),
    field('order_ref', 'string', 'Order', 'المرجع', { list: true }),
    field('date', 'date', 'Date', 'التاريخ'),
    field('subtotal', 'money', 'Subtotal', 'قبل الضريبة'),
    field('tax', 'money', 'VAT', 'الضريبة'),
    field('total', 'money', 'Total', 'الإجمالي', { list: true }),
    field('paid_amount', 'money', 'Paid', 'المدفوع', { list: true }),
    field('status', 'enum', 'Status', 'الحالة', { list: true, options: enumOpts(['open', 'Open', 'مفتوحة'], ['partial', 'Partially paid', 'مدفوعة جزئياً'], ['paid', 'Paid', 'مدفوعة']) }),
  ],
  lines: { table: 'acc_invoice_lines', fk: 'invoice_id', fields: [
    field('name', 'string', 'Item', 'البند'),
    field('qty', 'number', 'Qty', 'الكمية'),
    field('unit_price', 'money', 'Unit price', 'سعر الوحدة'),
    field('line_total', 'money', 'Total before VAT', 'الإجمالي قبل الضريبة'),
    field('vat', 'money', 'VAT (15%)', 'الضريبة'),
  ] },
  actions: [
    { key: 'pay', label: { en: 'Register payment', ar: 'تسجيل دفعة' }, method: 'POST', path: '/accounting/invoices/:id/pay',
      when: { field: 'status', in: ['open', 'partial'] }, style: 'primary',
      prompt: { field: 'amount', label: { en: 'Amount (empty = full balance)', ar: 'المبلغ (فارغ = كامل المتبقي)' } } },
  ],
  hooks: { lockedReason: readOnlyLock },
};

const entries: ResourceDef = {
  name: 'journal', table: 'acc_entries', label: { en: 'Journal entry', ar: 'قيد يومية' }, searchable: ['memo', 'source'],
  noCreate: true, noDelete: true,
  fields: [
    field('date', 'date', 'Date', 'التاريخ', { list: true }),
    field('memo', 'string', 'Memo', 'البيان', { list: true }),
    field('source', 'string', 'Source', 'المصدر', { list: true }),
  ],
  lines: { table: 'acc_entry_lines', fk: 'entry_id', fields: [
    field('account', 'string', 'Account', 'الحساب'),
    field('debit', 'money', 'Debit', 'مدين'),
    field('credit', 'money', 'Credit', 'دائن'),
  ] },
  hooks: { lockedReason: readOnlyLock },
};

function postEntry(ctx: AppContext, e: JournalEntryInput): number {
  const dr = round2(e.lines.reduce((s, l) => s + (l.debit ?? 0), 0));
  const cr = round2(e.lines.reduce((s, l) => s + (l.credit ?? 0), 0));
  if (dr !== cr || dr === 0) throw new HttpError(500, `Unbalanced journal entry (${dr} vs ${cr}) for ${e.source}`);
  for (const l of e.lines)
    if (!ctx.db.get('SELECT 1 x FROM acc_accounts WHERE code = ?', l.account)) throw new HttpError(500, `Unknown account ${l.account}`);
  const id = ctx.db.run('INSERT INTO acc_entries (date, memo, source) VALUES (?,?,?)', e.date, e.memo, e.source).id;
  for (const l of e.lines)
    ctx.db.run('INSERT INTO acc_entry_lines (entry_id, account, debit, credit) VALUES (?,?,?,?)', id, l.account, l.debit ?? 0, l.credit ?? 0);
  return id;
}

/** Copy the document lines onto the invoice so it stays complete even if the order changes later. VAT per line, last line absorbs rounding so lines add up to the invoice tax. */
function saveLines(ctx: AppContext, invoiceId: number, lines: { name: string; qty: number; unitPrice: number }[], tax: number) {
  let left = tax;
  lines.forEach((l, i) => {
    const lt = round2(l.qty * l.unitPrice);
    const vat = i === lines.length - 1 ? round2(left) : round2(lt * 0.15);
    left = round2(left - vat);
    ctx.db.run('INSERT INTO acc_invoice_lines (invoice_id, name, qty, unit_price, line_total, vat) VALUES (?,?,?,?,?,?)', invoiceId, l.name, l.qty, l.unitPrice, lt, vat);
  });
}

function createInvoice(ctx: AppContext, kind: 'customer' | 'vendor', partner: string, orderRef: string, subtotal: number, tax: number, total: number, lines: { name: string; qty: number; unitPrice: number }[] = [], date?: string) {
  const number = ctx.nextNumber(kind === 'customer' ? 'INV' : 'BILL');
  const id = ctx.db.run(
    `INSERT INTO acc_invoices (number, kind, partner_name, order_ref, date, subtotal, tax, total, paid_amount, status) VALUES (?,?,?,?,?,?,?,?,0,'open')`,
    number, kind, partner, orderRef, date ?? ctx.today(), subtotal, tax, total).id;
  saveLines(ctx, id, lines, tax);
  ctx.bus.publish('accounting.invoice.created', { invoiceId: id, number, orderNumber: orderRef, total });
  return { id, number };
}

function balances(ctx: AppContext) {
  return ctx.db.all(`SELECT a.code, a.name, a.type, COALESCE(SUM(l.debit),0) debit, COALESCE(SUM(l.credit),0) credit
    FROM acc_accounts a LEFT JOIN acc_entry_lines l ON l.account = a.code GROUP BY a.code ORDER BY a.code`)
    .map((r) => ({ ...r, balance: round2(['asset', 'expense'].includes(r.type) ? r.debit - r.credit : r.credit - r.debit) }));
}

export const accounting: ModuleManifest = {
  name: 'accounting',
  label: { en: 'Accounting', ar: 'المحاسبة' },
  dependsOn: [],
  roles: ['accountant'],
  menu: [
    { key: 'acc-invoices', path: '/accounting/invoices', icon: 'invoice', label: { en: 'Invoices & bills', ar: 'الفواتير' } },
    { key: 'acc-journal', path: '/accounting/journal', icon: 'book', label: { en: 'Journal', ar: 'قيود اليومية' } },
    { key: 'acc-accounts', path: '/accounting/accounts', icon: 'account', label: { en: 'Chart of accounts', ar: 'دليل الحسابات' } },
    { key: 'acc-reports', path: '/accounting/reports', icon: 'chart', label: { en: 'Reports', ar: 'التقارير' } },
  ],
  // Older databases (the live demo) get the shrinkage account without a reseed.
  migrations: [`INSERT INTO acc_accounts (code, name, type) SELECT '5100', 'Inventory adjustments (shrinkage)', 'expense'
    WHERE EXISTS (SELECT 1 FROM acc_accounts) AND NOT EXISTS (SELECT 1 FROM acc_accounts WHERE code = '5100')`,
    `INSERT INTO acc_accounts (code, name, type) SELECT '5200', 'Purchases (non-stock expenses)', 'expense'
    WHERE EXISTS (SELECT 1 FROM acc_accounts) AND NOT EXISTS (SELECT 1 FROM acc_accounts WHERE code = '5200')`],
  resources: [invoices, entries, accounts],
  services(ctx) {
    const api: AccountingApi = { postEntry: (e) => postEntry(ctx, e) };
    ctx.services.register('accounting', api);
  },
  routes(ctx, router) {
    const api = router.scoped('accounting');
    api.post('/invoices/:id/pay', (req) => {
      const inv = getRecord(ctx.db, invoices, req.params.id!);
      const balance = round2(inv.total - inv.paid_amount);
      if (inv.status === 'paid' || balance <= 0) throw new HttpError(409, 'Already paid');
      const raw = req.body.amount;
      const amount = raw === undefined || raw === null || raw === '' ? balance : Number(raw);
      if (!Number.isFinite(amount)) throw badRequest('Amount must be a number');
      if (amount <= 0) throw badRequest('Amount must be greater than zero');
      if (round2(amount) > balance) throw badRequest(`Amount ${raw} is more than the balance ${balance}`);
      const pay = round2(amount);
      const isCust = inv.kind === 'customer';
      postEntry(ctx, {
        date: ctx.today(), memo: `Payment ${inv.number}`, source: `payment:${inv.number}`,
        lines: isCust ? [{ account: A.cash, debit: pay }, { account: A.ar, credit: pay }]
          : [{ account: A.ap, debit: pay }, { account: A.cash, credit: pay }],
      });
      const left = round2(balance - pay);
      patchRecord(ctx.db, 'acc_invoices', inv.id, { paid_amount: round2(inv.paid_amount + pay), status: left === 0 ? 'paid' : 'partial' });
      ctx.bus.publish('accounting.payment.registered', { invoiceId: inv.id, number: inv.number, kind: inv.kind, amount: pay, balance: left });
      if (left === 0) ctx.bus.publish('accounting.invoice.paid', { invoiceId: inv.id, number: inv.number, kind: inv.kind, orderNumber: inv.order_ref, amount: inv.total });
      return getRecord(ctx.db, invoices, inv.id);
    });
    api.get('/invoices/:id/print', (req) => invoiceHtml(getRecord(ctx.db, invoices, req.params.id!)));
    api.get('/reports/trial-balance', () => {
      const rows = balances(ctx);
      return { rows, totalDebit: round2(rows.reduce((s, r) => s + r.debit, 0)), totalCredit: round2(rows.reduce((s, r) => s + r.credit, 0)) };
    });
    api.get('/reports/pnl', () => {
      const rows = balances(ctx);
      const rev = rows.filter((r) => r.type === 'revenue'), exp = rows.filter((r) => r.type === 'expense');
      const revenue = round2(rev.reduce((s, r) => s + r.balance, 0)), expenses = round2(exp.reduce((s, r) => s + r.balance, 0));
      return { revenue: rev, expenses: exp, totalRevenue: revenue, totalExpenses: expenses, netProfit: round2(revenue - expenses) };
    });
    api.get('/reports/balance-sheet', () => {
      const rows = balances(ctx);
      const pick = (t: string) => rows.filter((r) => r.type === t);
      const assets = pick('asset'), liabilities = pick('liability'), equity = pick('equity');
      const pnl = round2(rows.filter((r) => r.type === 'revenue').reduce((s, r) => s + r.balance, 0) - rows.filter((r) => r.type === 'expense').reduce((s, r) => s + r.balance, 0));
      const t = (xs: any[]) => round2(xs.reduce((s, r) => s + r.balance, 0));
      return { assets, liabilities, equity, currentProfit: pnl, totalAssets: t(assets), totalLiabilities: t(liabilities), totalEquity: round2(t(equity) + pnl) };
    });
    /** Weekly or monthly summary straight from the journal. ?by=week|month, optional from/to (YYYY-MM-DD). */
    api.get('/reports/periodic', (req) => {
      const by = req.query.by === 'month' ? 'month' : 'week';
      const fmt = by === 'month' ? '%Y-%m' : '%Y-W%W';
      const from = req.query.from ?? '0000-01-01', to = req.query.to ?? '9999-12-31';
      const rows = ctx.db.all(`SELECT strftime('${fmt}', e.date) period, MIN(e.date) start, MAX(e.date) end,
        SUM(CASE WHEN l.account = ? AND e.source NOT LIKE 'sales_return:%' THEN l.credit - l.debit ELSE 0 END) sales,
        SUM(CASE WHEN l.account = ? AND e.source LIKE 'sales_return:%' THEN l.debit - l.credit ELSE 0 END) returns,
        SUM(CASE WHEN l.account = ? THEN l.debit - l.credit ELSE 0 END) cogs,
        SUM(CASE WHEN l.account = ? AND e.source LIKE 'purchase_order:%' THEN l.debit ELSE 0 END) purchases,
        SUM(CASE WHEN l.account = ? THEN l.debit - l.credit ELSE 0 END) payroll,
        SUM(CASE WHEN l.account = ? THEN l.debit - l.credit ELSE 0 END) shrink,
        SUM(CASE WHEN l.account = ? THEN l.debit - l.credit ELSE 0 END) cash_net
        FROM acc_entries e JOIN acc_entry_lines l ON l.entry_id = e.id
        WHERE e.date >= ? AND e.date <= ? AND e.source != 'opening' GROUP BY period ORDER BY period`,
        A.revenue, A.revenue, A.cogs, A.inventory, A.salaries, A.shrink, A.cash, from, to)
        .map((r) => {
          const net = round2(r.sales - r.returns), cogs = round2(r.cogs), payroll = round2(r.payroll), shrink = round2(r.shrink);
          return { period: r.period, start: r.start, end: r.end, sales: round2(r.sales), returns: round2(r.returns), netSales: net,
            cogs, grossProfit: round2(net - cogs), purchases: round2(r.purchases), payroll, adjustments: shrink, netProfit: round2(net - cogs - payroll - shrink), cashNet: round2(r.cash_net) };
        });
      const tot = (k: string) => round2(rows.reduce((s: number, r: any) => s + r[k], 0));
      return { by, rows, totals: { sales: tot('sales'), returns: tot('returns'), netSales: tot('netSales'), cogs: tot('cogs'),
        grossProfit: tot('grossProfit'), purchases: tot('purchases'), payroll: tot('payroll'), adjustments: tot('adjustments'), netProfit: tot('netProfit'), cashNet: tot('cashNet') } };
    });
    void badRequest; void notFound;
  },
  subscriptions(ctx) {
    ctx.bus.subscribe('sales.order.confirmed', 'accounting.sales-invoice', (e) => {
      const inv = createInvoice(ctx, 'customer', e.customerName, e.number, e.subtotal, e.tax, e.total, e.lines);
      postEntry(ctx, { date: ctx.today(), memo: `Invoice ${inv.number}`, source: `sales_order:${e.number}`,
        lines: [{ account: A.ar, debit: e.total }, { account: A.revenue, credit: e.subtotal }, ...(e.tax ? [{ account: A.vatOut, credit: e.tax }] : [])] });
    });
    ctx.bus.subscribe('inventory.stock.deducted', 'accounting.cogs', (e) => {
      if (e.costOfGoods <= 0) return;
      postEntry(ctx, { date: ctx.today(), memo: `Cost of goods ${e.orderNumber}`, source: `sales_order:${e.orderNumber}`,
        lines: [{ account: A.cogs, debit: e.costOfGoods }, { account: A.inventory, credit: e.costOfGoods }] });
    });
    ctx.bus.subscribe('sales.return.posted', 'accounting.credit-note', (e) => {
      const number = ctx.nextNumber('CN');
      const cnId = ctx.db.run(`INSERT INTO acc_invoices (number, kind, partner_name, order_ref, date, subtotal, tax, total, paid_amount, status) VALUES (?,?,?,?,?,?,?,?,?,'paid')`,
        number, 'credit', e.customerName, e.orderNumber, ctx.today(), e.subtotal, e.tax, e.total, e.total).id;
      saveLines(ctx, cnId, e.lines, e.tax);
      postEntry(ctx, { date: ctx.today(), memo: `Credit note ${number} (return ${e.number})`, source: `sales_return:${e.number}`,
        lines: [{ account: A.revenue, debit: e.subtotal }, ...(e.tax ? [{ account: A.vatOut, debit: e.tax }] : []), { account: A.ar, credit: e.total }] });
    });
    ctx.bus.subscribe('inventory.stock.returned', 'accounting.return-cogs', (e) => {
      if (e.costOfGoods <= 0) return;
      postEntry(ctx, { date: ctx.today(), memo: `Cost reversal ${e.returnNumber}`, source: `sales_return:${e.returnNumber}`,
        lines: [{ account: A.inventory, debit: e.costOfGoods }, { account: A.cogs, credit: e.costOfGoods }] });
    });
    ctx.bus.subscribe('inventory.stock.adjusted', 'accounting.stock-adjustment', (e) => {
      const v = Math.abs(e.value);
      if (v === 0) return;
      postEntry(ctx, { date: ctx.today(), memo: `Stock adjustment ${e.ref} ${e.note}`.trim(), source: `stock_adjustment:${e.ref}`,
        lines: e.value < 0 ? [{ account: A.shrink, debit: v }, { account: A.inventory, credit: v }]
          : [{ account: A.inventory, debit: v }, { account: A.shrink, credit: v }] });
    });
    ctx.bus.subscribe('purchasing.order.received', 'accounting.vendor-bill', (e) => {
      const bill = createInvoice(ctx, 'vendor', e.vendorName, e.number, e.subtotal, e.tax, e.total, e.lines);
      postEntry(ctx, { date: ctx.today(), memo: `Vendor bill ${bill.number}`, source: `purchase_order:${e.number}`,
        lines: [{ account: A.inventory, debit: e.subtotal }, ...(e.tax ? [{ account: A.vatIn, debit: e.tax }] : []), { account: A.ap, credit: e.total }] });
    });
    ctx.bus.subscribe('purchasing.receipt.confirmed', 'accounting.receipt-bill', (e) => {
      const bill = createInvoice(ctx, 'vendor', e.vendorName, e.number, e.subtotal, e.tax, e.total, e.lines.map((l) => ({ name: l.name, qty: l.qty, unitPrice: l.unitPrice })), e.date);
      postEntry(ctx, { date: e.date, memo: `Vendor bill ${bill.number} (receipt ${e.number}${e.invoiceNo ? `, supplier invoice ${e.invoiceNo}` : ''})`, source: `purchase_receipt:${e.number}`,
        lines: [...(e.stockSubtotal ? [{ account: A.inventory, debit: e.stockSubtotal }] : []), ...(e.expenseSubtotal ? [{ account: A.purchases, debit: e.expenseSubtotal }] : []),
          ...(e.tax ? [{ account: A.vatIn, debit: e.tax }] : []), { account: A.ap, credit: e.total }] });
    });
    ctx.bus.subscribe('hr.payroll.run', 'accounting.payroll', (e) => {
      postEntry(ctx, { date: ctx.today(), memo: `Payroll ${e.period}`, source: `payroll:${e.period}`,
        lines: [{ account: A.salaries, debit: e.gross }, { account: A.cash, credit: e.gross }] });
    });
  },
  kpis(ctx) {
    const b = Object.fromEntries(balances(ctx).map((r) => [r.code, r.balance]));
    const profit = round2((b[A.revenue] ?? 0) - (b[A.cogs] ?? 0) - (b[A.shrink] ?? 0) - (b[A.salaries] ?? 0));
    return [
      { key: 'acc.cash', label: { en: 'Cash', ar: 'النقد' }, value: b[A.cash] ?? 0, format: 'money', icon: 'wallet' },
      { key: 'acc.ar', label: { en: 'Receivables', ar: 'مستحقات العملاء' }, value: b[A.ar] ?? 0, format: 'money', icon: 'invoice' },
      { key: 'acc.ap', label: { en: 'Payables', ar: 'مستحقات الموردين' }, value: b[A.ap] ?? 0, format: 'money', icon: 'invoice' },
      { key: 'acc.profit', label: { en: 'Net profit', ar: 'صافي الربح' }, value: profit, format: 'money', icon: 'chart' },
    ];
  },
  seed(ctx) {
    const chart: [string, string, string][] = [
      [A.cash, 'Cash and bank', 'asset'], [A.ar, 'Accounts receivable', 'asset'], [A.inventory, 'Inventory', 'asset'],
      [A.vatIn, 'VAT receivable (input)', 'asset'], [A.ap, 'Accounts payable', 'liability'], [A.vatOut, 'VAT payable (output)', 'liability'],
      [A.equity, "Owner's equity", 'equity'], [A.revenue, 'Sales revenue', 'revenue'], [A.cogs, 'Cost of goods sold', 'expense'],
      [A.shrink, 'Inventory adjustments (shrinkage)', 'expense'], [A.purchases, 'Purchases (non-stock expenses)', 'expense'], [A.salaries, 'Salaries expense', 'expense'],
    ];
    for (const [code, name, type] of chart) ctx.db.run('INSERT INTO acc_accounts (code,name,type) VALUES (?,?,?)', code, name, type);
    // Demo opening balances. Stock value equals the inventory demo seed (12x2500 + 25x480 + 40x70 + 60x38 + 8x610 + 3x1250).
    postEntry(ctx, { date: ctx.today(), memo: 'Opening balances (demo data)', source: 'opening',
      lines: [{ account: A.cash, debit: 200000 }, { account: A.inventory, debit: 55710 }, { account: A.equity, credit: 255710 }] });
  },
};
