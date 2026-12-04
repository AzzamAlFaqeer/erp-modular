import type { Row } from './db.ts';
import { badRequest } from './errors.ts';
import { round2, sum, vatOf } from './money.ts';

/**
 * Shared by sales and purchasing documents: validates lines, snapshots the product name,
 * defaults the unit price, and computes line totals + header subtotal / VAT / total.
 * `lookup` is supplied by the caller (through a contract), so core stays module-agnostic.
 */
export function priceDocument(
  rec: Row,
  lines: Row[] | undefined,
  lookup: (productId: number) => { name: string; defaultPrice: number } | undefined,
) {
  if (!lines || lines.length === 0) throw badRequest('Add at least one line');
  for (const l of lines) {
    const p = lookup(Number(l.product_id));
    if (!p) throw badRequest(`Product ${l.product_id} not found`);
    const qty = Number(l.qty);
    if (!Number.isFinite(qty) || qty <= 0) throw badRequest('Quantity must be greater than zero');
    const price = l.unit_price === undefined || l.unit_price === null || l.unit_price === '' ? p.defaultPrice : Number(l.unit_price);
    if (!Number.isFinite(price) || price < 0) throw badRequest('Unit price is invalid');
    l.name = p.name;
    l.qty = qty;
    l.unit_price = round2(price);
    l.line_total = round2(qty * price);
  }
  rec.subtotal = sum(lines.map((l) => l.line_total));
  rec.tax = vatOf(rec.subtotal);
  rec.total = round2(rec.subtotal + rec.tax);
}

export const docLineFields = () => [
  { name: 'product_id', type: 'ref' as const, label: { en: 'Product', ar: 'المنتج' }, required: true, ref: { path: '/inventory/products', label: 'name' } },
  { name: 'name', type: 'string' as const, label: { en: 'Description', ar: 'الوصف' } },
  { name: 'qty', type: 'number' as const, label: { en: 'Qty', ar: 'الكمية' }, required: true },
  { name: 'unit_price', type: 'money' as const, label: { en: 'Unit price', ar: 'سعر الوحدة' } },
  { name: 'line_total', type: 'money' as const, label: { en: 'Total', ar: 'الإجمالي' } },
];
