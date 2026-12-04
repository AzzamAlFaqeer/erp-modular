/** Receipt reading with Workers AI vision (free daily allowance). Pure function of (AI binding, image) so it can be swapped or mocked. */
export const RECEIPT_SCHEMA = {
  type: 'object',
  properties: {
    supplier: { type: 'string' }, vat_number: { type: 'string' }, date: { type: 'string' }, invoice_no: { type: 'string' },
    lines: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, code: { type: 'string' }, qty: { type: 'number' }, unit_price: { type: 'number' }, line_total: { type: 'number' } }, required: ['name', 'qty', 'unit_price', 'line_total'] } },
    subtotal: { type: 'number' }, vat: { type: 'number' }, total: { type: 'number' },
  },
  required: ['supplier', 'lines', 'total'],
};

const PROMPT = `You read purchase receipts and tax invoices (often Arabic, sometimes bilingual). Extract exactly what is printed, do not invent values.
Return JSON with: supplier (seller company name), vat_number (seller VAT/tax number, digits only), date (YYYY-MM-DD; if the receipt shows DD/MM/YYYY convert it), invoice_no (transaction or invoice number), lines (every item row, in order: name = the item description text in Arabic or English printed with the item, code = the barcode or item number, qty, unit_price, line_total), subtotal (total before VAT), vat (VAT amount), total (grand total including VAT).
Copy line prices exactly as printed (on Saudi retail receipts they usually already include VAT). Use dot decimals and plain numbers. Use null for anything not printed.`;

export const MODELS = ['@cf/meta/llama-4-scout-17b-16e-instruct', '@cf/meta/llama-3.2-11b-vision-instruct'];

export async function readReceipt(ai: { run(model: string, input: unknown): Promise<any> }, dataUrl: string, only?: string) {
  let lastErr = 'no model answered';
  for (const model of only && MODELS.includes(only) ? [only] : MODELS) {
    try {
      const out = await ai.run(model, {
        messages: [{ role: 'user', content: [{ type: 'text', text: PROMPT }, { type: 'image_url', image_url: { url: dataUrl } }] }],
        response_format: { type: 'json_schema', json_schema: RECEIPT_SCHEMA },
        max_tokens: 4096,
      });
      let r = out?.response;
      if (typeof r === 'string') {
        const m = r.match(/\{[\s\S]*\}/);
        r = m ? JSON.parse(m[0]) : null;
      }
      if (r && typeof r === 'object') return { model, data: r };
      lastErr = `${model}: empty answer`;
    } catch (e: any) {
      lastErr = `${model}: ${String(e?.message ?? e).slice(0, 200)}`;
    }
  }
  throw new Error(lastErr);
}
