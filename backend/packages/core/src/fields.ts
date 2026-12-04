import type { FieldDef, FieldType } from '@erp/contracts';

type Opts = Partial<Omit<FieldDef, 'name' | 'type' | 'label'>>;
/** Short builder so modules declare fields in one line. */
export const field = (name: string, type: FieldType, en: string, ar: string, o: Opts = {}): FieldDef => ({
  name,
  type,
  label: { en, ar },
  ...o,
});
export const enumOpts = (...o: [string, string, string][]) => o.map(([value, en, ar]) => ({ value, en, ar }));

/** Shared columns for a sales/purchase document header (totals are read-only, computed from lines). */
export const docTotals = (): FieldDef[] => [
  field('subtotal', 'money', 'Subtotal', 'المجموع قبل الضريبة', { readOnly: true, default: 0, list: false }),
  field('tax', 'money', 'VAT (15%)', 'ضريبة القيمة المضافة', { readOnly: true, default: 0 }),
  field('total', 'money', 'Total', 'الإجمالي', { readOnly: true, default: 0, list: true }),
];
