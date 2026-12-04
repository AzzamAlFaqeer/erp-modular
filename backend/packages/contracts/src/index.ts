/**
 * @erp/contracts: the ONLY package modules may share with each other.
 * It holds (1) the public service API each module exposes and (2) the domain events.
 * Types only: no logic, no imports from any module. Events are versioned by adding fields
 * (never removing or renaming); a breaking change gets a new event name.
 */

// ---------- Public service APIs (synchronous, called through ctx.services) ----------
export interface ProductInfo {
  id: number;
  sku: string;
  name: string;
  price: number;
  cost: number;
  onHand: number;
}
export interface InventoryApi {
  getProduct(id: number): ProductInfo | undefined;
  available(productId: number): number;
}
export interface ContactInfo {
  id: number;
  name: string;
  company: string | null;
  kind: 'lead' | 'customer';
}
export interface CrmApi {
  getCustomer(id: number): ContactInfo | undefined;
}
export interface VendorInfo {
  id: number;
  name: string;
}
export interface PurchasingApi {
  getVendor(id: number): VendorInfo | undefined;
}
export interface AccountingApi {
  /** Posts a balanced journal entry. Throws if debits != credits. */
  postEntry(e: JournalEntryInput): number;
}
export interface JournalEntryInput {
  date: string;
  memo: string;
  source: string; // e.g. "sales_order:SO-0001"
  lines: { account: string; debit?: number; credit?: number }[];
}
export interface HrApi {
  activeEmployeeCount(): number;
}
export interface ServiceMap {
  inventory: InventoryApi;
  crm: CrmApi;
  purchasing: PurchasingApi;
  accounting: AccountingApi;
  hr: HrApi;
}
export type ServiceName = keyof ServiceMap;

// ---------- Domain events (asynchronous, via the outbox) ----------
export interface DocLine {
  productId: number;
  name: string;
  qty: number;
  unitPrice: number; // sales: sell price, purchasing: buy cost
}
export interface EventMap {
  'sales.order.confirmed': {
    orderId: number;
    number: string;
    customerId: number;
    customerName: string;
    lines: DocLine[];
    subtotal: number;
    tax: number;
    total: number;
  };
  'sales.return.posted': {
    returnId: number;
    number: string;
    orderNumber: string;
    customerName: string;
    lines: DocLine[];
    subtotal: number;
    tax: number;
    total: number;
  };
  'inventory.stock.returned': { returnNumber: string; orderNumber: string; costOfGoods: number };
  'inventory.stock.adjusted': { ref: string; note: string; value: number }; // value: signed cost value (negative = loss)
  'sales.order.paid': { orderId: number; number: string };
  'purchasing.order.received': {
    orderId: number;
    number: string;
    vendorId: number;
    vendorName: string;
    lines: DocLine[];
    subtotal: number;
    tax: number;
    total: number;
  };
  /** A reviewed purchase receipt (scanned or typed). Lines with productId go to stock; the others are non-stock expense. */
  'purchasing.receipt.confirmed': {
    receiptId: number;
    number: string;
    vendorName: string;
    invoiceNo: string | null;
    date: string;
    lines: { productId: number | null; name: string; qty: number; unitPrice: number; lineTotal: number }[];
    stockSubtotal: number;
    expenseSubtotal: number;
    subtotal: number;
    tax: number;
    total: number;
  };
  'inventory.stock.deducted': {
    orderNumber: string;
    costOfGoods: number; // total cost value leaving stock
  };
  'inventory.stock.received': { orderNumber: string; value: number };
  'accounting.invoice.created': { invoiceId: number; number: string; orderNumber: string; total: number };
  'accounting.payment.registered': { invoiceId: number; number: string; kind: 'customer' | 'vendor'; amount: number; balance: number };
  /** Fired once, when the invoice is fully settled. */
  'accounting.invoice.paid': { invoiceId: number; number: string; kind: 'customer' | 'vendor'; orderNumber: string; amount: number };
  'crm.customer.created': { customerId: number; name: string };
  'hr.payroll.run': { period: string; gross: number; headcount: number };
}
export type EventName = keyof EventMap;

// ---------- Module manifest shared shapes (used by core registry and the Flutter shell via /meta) ----------
export type FieldType = 'string' | 'text' | 'int' | 'number' | 'money' | 'date' | 'bool' | 'enum' | 'ref';
export interface FieldDef {
  name: string;
  type: FieldType;
  label: { en: string; ar: string };
  required?: boolean;
  readOnly?: boolean;
  list?: boolean; // show as a column in list view
  options?: { value: string; en: string; ar: string }[]; // for enum
  ref?: { path: string; label: string; filter?: Record<string, string> }; // for ref
  default?: string | number | boolean;
}
export interface MenuItem {
  key: string;
  path: string;
  icon: string;
  label: { en: string; ar: string };
}
export interface Kpi {
  key: string;
  label: { en: string; ar: string };
  value: number;
  format: 'money' | 'int';
  icon: string;
}
