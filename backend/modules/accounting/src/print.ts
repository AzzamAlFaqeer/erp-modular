import qrcode from 'qrcode-generator';

export const SELLER = { name: 'شركة العزام التجريبية (بيانات تجريبية)', vat: '300000000000003', address: 'الرياض، المملكة العربية السعودية (عنوان تجريبي)' };

/** ZATCA Phase 1 QR payload: TLV (tag, length, UTF-8 value) for tags 1..5, base64 encoded. */
export function zatcaTlv(seller: string, vat: string, timestamp: string, total: number, vatAmount: number): string {
  const enc = new TextEncoder();
  const parts = [seller, vat, timestamp, total.toFixed(2), vatAmount.toFixed(2)].map((v) => enc.encode(v));
  const bytes: number[] = [];
  parts.forEach((p, i) => {
    if (p.length > 255) throw new Error('TLV value too long');
    bytes.push(i + 1, p.length, ...p);
  });
  return btoa(String.fromCharCode(...bytes));
}

export function decodeTlv(b64: string): string[] {
  const bin = atob(b64);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  const out: string[] = [];
  for (let i = 0; i < bytes.length; ) {
    const len = bytes[i + 1]!;
    out.push(new TextDecoder().decode(bytes.slice(i + 2, i + 2 + len)));
    i += 2 + len;
  }
  return out;
}

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const money = (n: number) => Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function invoiceHtml(inv: Record<string, any>): { html: string; qr: string } {
  const qr = zatcaTlv(SELLER.name, SELLER.vat, `${inv.date}T00:00:00Z`, inv.total, inv.tax);
  const q = qrcode(0, 'M');
  q.addData(qr, 'Byte');
  q.make();
  const svg = q.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  const kind = inv.kind === 'customer' ? 'فاتورة ضريبية مبسطة' : inv.kind === 'credit' ? 'إشعار دائن' : 'فاتورة مورّد';
  const rows: [string, string][] = [
    ['المجموع قبل الضريبة', money(inv.subtotal)], ['ضريبة القيمة المضافة (15%)', money(inv.tax)],
    ['الإجمالي', money(inv.total)], ['المدفوع', money(inv.paid_amount)], ['المتبقي', money(inv.total - inv.paid_amount)],
  ];
  const lines: Record<string, any>[] = inv.lines ?? [];
  const lineRows = lines.length
    ? lines.map((l, i) => `<tr><td>${i + 1}</td><td>${esc(l.name)}</td><td>${l.qty}</td><td>${money(l.unit_price)}</td><td>${money(l.line_total)}</td><td>${money(l.vat)}</td><td>${money(l.line_total + l.vat)}</td></tr>`).join('')
    : `<tr><td colspan="7">تفاصيل البنود غير محفوظة لهذه الفاتورة القديمة</td></tr>`;
  const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${esc(inv.number)}</title>
<style>body{font-family:Tahoma,Arial,sans-serif;margin:32px;color:#111}h1{margin:0 0 4px}table{border-collapse:collapse;width:100%;margin-top:16px}
td,th{border:1px solid #bbb;padding:8px;text-align:right}th{background:#f1f1f1}.meta td{border:none;padding:2px 0}.qr{width:150px;height:150px}
.lines td,.lines th{font-size:13px}.totals{width:50%;margin-right:0;margin-left:auto}.foot{margin-top:24px;font-size:12px;color:#555}.top{display:flex;justify-content:space-between;align-items:flex-start}</style></head><body>
<div class="top"><div><h1>${kind}</h1><table class="meta"><tr><td>رقم الفاتورة:</td><td>${esc(inv.number)}</td></tr>
<tr><td>التاريخ:</td><td>${esc(inv.date)}</td></tr><tr><td>المرجع:</td><td>${esc(inv.order_ref)}</td></tr>
<tr><td>البائع:</td><td>${esc(SELLER.name)}</td></tr><tr><td>الرقم الضريبي:</td><td>${SELLER.vat}</td></tr>
<tr><td>عنوان البائع:</td><td>${esc(SELLER.address)}</td></tr><tr><td>${inv.kind === 'vendor' ? 'المورّد' : 'المشتري'}:</td><td>${esc(inv.partner_name)}</td></tr></table></div><div class="qr">${svg}</div></div>
<table class="lines"><tr><th>#</th><th>البند</th><th>الكمية</th><th>سعر الوحدة</th><th>الإجمالي قبل الضريبة</th><th>الضريبة 15%</th><th>الإجمالي شامل الضريبة</th></tr>${lineRows}</table>
<table class="totals">${rows.map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`).join('')}</table>
<p class="foot">بيانات تجريبية. رمز QR بصيغة المرحلة الأولى من هيئة الزكاة (TLV بترميز base64). لا يشمل المرحلة الثانية (XML موقّع وربط مع منصة فاتورة).</p>
</body></html>`;
  return { html, qr };
}
