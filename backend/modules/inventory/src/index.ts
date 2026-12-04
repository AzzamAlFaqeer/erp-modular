import { HttpError, badRequest, enumOpts, field, notFound, patchRecord, round2 } from '@erp/core';
import type { AppContext, ModuleManifest } from '@erp/core';
import type { InventoryApi } from '@erp/contracts';

const LEDGER_LOCK = () => 'The stock ledger is read-only. Use a stock adjustment instead.';

/** Default warehouse = the first one created. Stock per warehouse lives in inv_stock; inv_products.on_hand stays the total. */
const defaultWarehouse = (ctx: AppContext): number => ctx.db.get('SELECT MIN(id) id FROM inv_warehouses')?.id ?? 1;

function stockAt(ctx: AppContext, productId: number, wh: number): number {
  return ctx.db.get('SELECT qty FROM inv_stock WHERE product_id = ? AND warehouse_id = ?', productId, wh)?.qty ?? 0;
}

/** One ledger line plus the warehouse balance. `total` false = a transfer leg (the product total does not change). */
function move(ctx: AppContext, productId: number, qty: number, kind: 'in' | 'out' | 'adjust' | 'transfer', ref: string, note = '', wh = defaultWarehouse(ctx), total = true) {
  if (total) ctx.db.run(`UPDATE inv_products SET on_hand = ROUND(on_hand + ?, 4) WHERE id = ?`, qty, productId);
  ctx.db.run(
    `INSERT INTO inv_stock (product_id, warehouse_id, qty) VALUES (?,?,?)
     ON CONFLICT(product_id, warehouse_id) DO UPDATE SET qty = ROUND(qty + excluded.qty, 4)`, productId, wh, qty);
  ctx.db.run(
    `INSERT INTO inv_stock_moves (product_id, qty, kind, ref, note, date, warehouse_id) VALUES (?,?,?,?,?,?,?)`,
    productId, qty, kind, ref, note, ctx.today(), wh);
}

/** Take stock out: default warehouse first, then the others by quantity. Any shortfall stays on the default warehouse (as before). */
function moveOut(ctx: AppContext, productId: number, qty: number, ref: string) {
  let left = qty;
  const def = defaultWarehouse(ctx);
  const rows = ctx.db.all('SELECT warehouse_id, qty FROM inv_stock WHERE product_id = ? AND qty > 0 ORDER BY warehouse_id = ? DESC, qty DESC', productId, def);
  for (const r of rows) {
    if (left <= 0) break;
    const take = Math.min(left, r.qty);
    move(ctx, productId, -take, 'out', ref, '', r.warehouse_id);
    left -= take;
  }
  if (left > 0) move(ctx, productId, -left, 'out', ref, '', def);
}

export const inventory: ModuleManifest = {
  name: 'inventory',
  label: { en: 'Inventory', ar: 'المخزون' },
  dependsOn: [],
  roles: ['warehouse', 'sales'],
  menu: [
    { key: 'inv-products', path: '/inventory/products', icon: 'inventory', label: { en: 'Products', ar: 'المنتجات' } },
    { key: 'inv-stock', path: '/inventory/stock', icon: 'inventory', label: { en: 'Stock by warehouse', ar: 'المخزون حسب المستودع' } },
    { key: 'inv-wh', path: '/inventory/warehouses', icon: 'store', label: { en: 'Warehouses', ar: 'المستودعات' } },
    { key: 'inv-moves', path: '/inventory/stock_moves', icon: 'swap', label: { en: 'Stock moves', ar: 'حركة المخزون' } },
  ],
  migrations: [
    'ALTER TABLE inv_stock_moves ADD COLUMN warehouse_id INTEGER',
    'CREATE UNIQUE INDEX IF NOT EXISTS ux_inv_stock_pw ON inv_stock(product_id, warehouse_id)',
    // Databases created before multi-warehouse: one main warehouse holding everything.
    `INSERT INTO inv_warehouses (code, name, city) SELECT 'MAIN', 'Main warehouse', 'Riyadh' WHERE EXISTS (SELECT 1 FROM inv_products) AND NOT EXISTS (SELECT 1 FROM inv_warehouses)`,
    `INSERT OR IGNORE INTO inv_stock (product_id, warehouse_id, qty) SELECT id, (SELECT MIN(id) FROM inv_warehouses), on_hand FROM inv_products WHERE EXISTS (SELECT 1 FROM inv_warehouses)`,
    'UPDATE inv_stock_moves SET warehouse_id = (SELECT MIN(id) FROM inv_warehouses) WHERE warehouse_id IS NULL',
  ],
  resources: [
    {
      name: 'warehouses', table: 'inv_warehouses', label: { en: 'Warehouse', ar: 'مستودع' },
      searchable: ['code', 'name', 'city'], sort: 'id',
      fields: [
        field('code', 'string', 'Code', 'الرمز', { required: true, list: true }),
        field('name', 'string', 'Name', 'الاسم', { required: true, list: true }),
        field('city', 'string', 'City', 'المدينة', { list: true }),
      ],
      hooks: {
        validate(rec, _l, ctx, existing) {
          if (ctx.db.get('SELECT id FROM inv_warehouses WHERE code = ? AND id != ?', rec.code, existing?.id ?? 0)) throw new HttpError(409, `Warehouse code ${rec.code} already exists`);
        },
      },
    },
    {
      name: 'stock', table: 'inv_stock', label: { en: 'Stock level', ar: 'رصيد مخزون' },
      noCreate: true, noDelete: true, sort: 'product_id',
      fields: [
        field('product_id', 'ref', 'Product', 'المنتج', { list: true, ref: { path: '/inventory/products', label: 'name' } }),
        field('warehouse_id', 'ref', 'Warehouse', 'المستودع', { list: true, ref: { path: '/inventory/warehouses', label: 'name' } }),
        field('qty', 'number', 'Quantity', 'الكمية', { list: true }),
      ],
      hooks: { lockedReason: () => 'Stock levels change only through moves, transfers and adjustments' },
    },
    {
      name: 'products', table: 'inv_products', label: { en: 'Product', ar: 'منتج' },
      searchable: ['sku', 'name', 'category'], sort: 'name',
      fields: [
        field('sku', 'string', 'SKU', 'رمز المنتج', { required: true, list: true }),
        field('name', 'string', 'Name', 'الاسم', { required: true, list: true }),
        field('category', 'string', 'Category', 'الفئة', { list: true }),
        field('uom', 'string', 'Unit', 'الوحدة', { default: 'pcs' }),
        field('price', 'money', 'Sale price', 'سعر البيع', { required: true, list: true }),
        field('cost', 'money', 'Cost (avg)', 'التكلفة (متوسط)', { default: 0 }),
        field('on_hand', 'number', 'On hand', 'الكمية المتوفرة', { readOnly: true, default: 0, list: true }),
        field('reorder_level', 'int', 'Reorder level', 'حد إعادة الطلب', { default: 5 }),
      ],
      hooks: {
        validate(rec, _l, ctx, existing) {
          if (Number(rec.price) < 0 || Number(rec.cost) < 0) throw badRequest('Price and cost cannot be negative');
          const dup = ctx.db.get('SELECT id FROM inv_products WHERE sku = ? AND id != ?', rec.sku, existing?.id ?? 0);
          if (dup) throw new HttpError(409, `SKU ${rec.sku} already exists`);
        },
      },
      actions: [],
    },
    {
      name: 'stock_moves', table: 'inv_stock_moves', label: { en: 'Stock move', ar: 'حركة مخزون' },
      noCreate: true, noDelete: true, sort: 'id',
      fields: [
        field('date', 'date', 'Date', 'التاريخ', { list: true }),
        field('product_id', 'ref', 'Product', 'المنتج', { list: true, ref: { path: '/inventory/products', label: 'name' } }),
        field('qty', 'number', 'Qty', 'الكمية', { list: true }),
        field('kind', 'enum', 'Type', 'النوع', { list: true, options: enumOpts(['in', 'In', 'دخول'], ['out', 'Out', 'خروج'], ['adjust', 'Adjustment', 'تسوية'], ['transfer', 'Transfer', 'تحويل']) }),
        field('warehouse_id', 'ref', 'Warehouse', 'المستودع', { list: true, ref: { path: '/inventory/warehouses', label: 'name' } }),
        field('ref', 'string', 'Reference', 'المرجع', { list: true }),
        field('note', 'string', 'Note', 'ملاحظة'),
      ],
      hooks: { lockedReason: LEDGER_LOCK },
    },
  ],
  services(ctx) {
    const api: InventoryApi = {
      getProduct(id) {
        const p = ctx.db.get('SELECT * FROM inv_products WHERE id = ?', id);
        return p && { id: p.id, sku: p.sku, name: p.name, price: p.price, cost: p.cost, onHand: p.on_hand };
      },
      available: (id) => ctx.db.get('SELECT on_hand FROM inv_products WHERE id = ?', id)?.on_hand ?? 0,
    };
    ctx.services.register('inventory', api);
  },
  routes(ctx, router) {
    const api = router.scoped('inventory');
    const warehouse = (id: unknown) => {
      const w = ctx.db.get('SELECT id, name FROM inv_warehouses WHERE id = ?', id ?? defaultWarehouse(ctx));
      if (!w) throw notFound('Warehouse not found');
      return w;
    };
    api.post('/adjust', (req) => {
      const { product_id, qty, note } = req.body;
      const q = Number(qty);
      if (!Number.isFinite(q) || q === 0) throw badRequest('qty must be a non-zero number');
      const p = ctx.db.get('SELECT * FROM inv_products WHERE id = ?', product_id);
      if (!p) throw notFound('Product not found');
      const w = warehouse(req.body.warehouse_id);
      if (stockAt(ctx, p.id, w.id) + q < 0) throw new HttpError(409, `Adjustment would make stock negative in ${w.name}`);
      move(ctx, p.id, q, 'adjust', 'ADJ', note ?? '', w.id);
      ctx.bus.publish('inventory.stock.adjusted', { ref: `ADJ-${p.sku}`, note: note ?? '', value: round2(q * p.cost) });
      return { ok: true, on_hand: round2(p.on_hand + q) };
    });
    // Moving stock between warehouses changes no total and has no accounting effect.
    api.post('/transfer', (req) => {
      const { product_id, from_warehouse_id, to_warehouse_id, qty, note } = req.body;
      const q = Number(qty);
      if (!Number.isFinite(q) || q <= 0) throw badRequest('qty must be a positive number');
      const p = ctx.db.get('SELECT * FROM inv_products WHERE id = ?', product_id);
      if (!p) throw notFound('Product not found');
      const from = warehouse(from_warehouse_id), to = warehouse(to_warehouse_id);
      if (from.id === to.id) throw badRequest('Choose two different warehouses');
      if (stockAt(ctx, p.id, from.id) < q) throw new HttpError(409, `Not enough stock in ${from.name}`);
      const ref = ctx.nextNumber('TRF');
      move(ctx, p.id, -q, 'transfer', ref, note ?? `To ${to.name}`, from.id, false);
      move(ctx, p.id, q, 'transfer', ref, note ?? `From ${from.name}`, to.id, false);
      return { ok: true, ref, from: stockAt(ctx, p.id, from.id), to: stockAt(ctx, p.id, to.id), on_hand: p.on_hand };
    });
  },
  subscriptions(ctx) {
    // A confirmed sale takes stock out and tells accounting what the goods cost.
    ctx.bus.subscribe('sales.order.confirmed', 'inventory.deduct', (e) => {
      let cogs = 0;
      for (const l of e.lines) {
        const p = ctx.db.get('SELECT cost FROM inv_products WHERE id = ?', l.productId);
        if (!p) continue;
        moveOut(ctx, l.productId, l.qty, e.number);
        cogs += l.qty * p.cost;
      }
      ctx.bus.publish('inventory.stock.deducted', { orderNumber: e.number, costOfGoods: round2(cogs) });
    });
    // A posted sales return puts the goods back at the current average cost and tells accounting the cost value.
    ctx.bus.subscribe('sales.return.posted', 'inventory.restock', (e) => {
      let cogs = 0;
      for (const l of e.lines) {
        const p = ctx.db.get('SELECT cost FROM inv_products WHERE id = ?', l.productId);
        if (!p) continue;
        move(ctx, l.productId, l.qty, 'in', e.number, `Return of ${e.orderNumber}`);
        cogs += l.qty * p.cost;
      }
      ctx.bus.publish('inventory.stock.returned', { returnNumber: e.number, orderNumber: e.orderNumber, costOfGoods: round2(cogs) });
    });
    // A received purchase (or a confirmed purchase receipt) brings stock in and updates the weighted-average cost.
    const receiveLines = (ref: string, lines: { productId: number; qty: number; unitPrice: number }[]) => {
      let value = 0;
      for (const l of lines) {
        const p = ctx.db.get('SELECT on_hand, cost FROM inv_products WHERE id = ?', l.productId);
        if (!p) continue;
        const base = Math.max(p.on_hand, 0);
        const newCost = base + l.qty > 0 ? round2((base * p.cost + l.qty * l.unitPrice) / (base + l.qty)) : l.unitPrice;
        patchRecord(ctx.db, 'inv_products', l.productId, { cost: newCost });
        move(ctx, l.productId, l.qty, 'in', ref);
        value += l.qty * l.unitPrice;
      }
      ctx.bus.publish('inventory.stock.received', { orderNumber: ref, value: round2(value) });
    };
    ctx.bus.subscribe('purchasing.order.received', 'inventory.receive', (e) => receiveLines(e.number, e.lines));
    ctx.bus.subscribe('purchasing.receipt.confirmed', 'inventory.receive-receipt', (e) =>
      receiveLines(e.number, e.lines.filter((l) => l.productId !== null).map((l) => ({ productId: l.productId!, qty: l.qty, unitPrice: l.unitPrice }))));
  },
  kpis(ctx) {
    const r = ctx.db.get(`SELECT COUNT(*) n, COALESCE(SUM(on_hand*cost),0) v,
      COALESCE(SUM(CASE WHEN on_hand <= reorder_level THEN 1 ELSE 0 END),0) low FROM inv_products`)!;
    return [
      { key: 'inv.value', label: { en: 'Stock value', ar: 'قيمة المخزون' }, value: round2(r.v), format: 'money', icon: 'inventory' },
      { key: 'inv.low', label: { en: 'Low stock items', ar: 'أصناف قاربت النفاد' }, value: r.low, format: 'int', icon: 'warning' },
    ];
  },
  seed(ctx) {
    const items: [string, string, string, number, number, number][] = [
      ['LAP-001', 'Business Laptop 15"', 'Electronics', 3200, 2500, 12],
      ['MON-024', 'Monitor 24"', 'Electronics', 650, 480, 25],
      ['KBD-010', 'Wireless Keyboard', 'Accessories', 120, 70, 40],
      ['MOU-011', 'Wireless Mouse', 'Accessories', 70, 38, 60],
      ['CHR-300', 'Ergonomic Chair', 'Furniture', 900, 610, 8],
      ['DSK-200', 'Standing Desk', 'Furniture', 1800, 1250, 3],
    ];
    if (!ctx.db.get("SELECT 1 x FROM inv_warehouses WHERE code = 'MAIN'"))
      ctx.db.run("INSERT INTO inv_warehouses (code, name, city) VALUES ('MAIN', 'Main warehouse', 'Riyadh')");
    ctx.db.run("INSERT INTO inv_warehouses (code, name, city) VALUES ('JED', 'Jeddah warehouse', 'Jeddah')");
    for (const [sku, name, cat, price, cost, qty] of items) {
      const id = ctx.db.run(`INSERT INTO inv_products (sku,name,category,uom,price,cost,on_hand,reorder_level) VALUES (?,?,?,?,?,?,0,5)`,
        sku, name, cat, 'pcs', price, cost).id;
      move(ctx, id, qty, 'in', 'OPENING', 'Opening stock (demo data)');
    }
    // One demo transfer so the second warehouse has stock: totals stay as seeded.
    move(ctx, 2, -5, 'transfer', ctx.nextNumber('TRF'), 'To Jeddah warehouse (demo data)', 1, false);
    move(ctx, 2, 5, 'transfer', 'TRF-0001', 'From Main warehouse (demo data)', 2, false);
  },
};
