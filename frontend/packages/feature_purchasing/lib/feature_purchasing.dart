import 'dart:js_interop';
import 'package:app_core/app_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

/// Purchasing contributes the AI receipt scanner. Receipts, vendors and orders are generic screens.
final purchasingFeature = FeatureModule('purchasing', pages: {
  '/purchasing/scan': (context) => const ScanReceiptPage(),
});

@JS('erpPickImage')
external JSPromise<JSString> _pickImage();

class _Line {
  final code = TextEditingController();
  final name = TextEditingController();
  final qty = TextEditingController(text: '1');
  final price = TextEditingController();
  final total = TextEditingController();
  int? productId;
  _Line();
  _Line.from(Map<String, dynamic> j) {
    code.text = '${j['code'] ?? ''}';
    name.text = '${j['name'] ?? ''}';
    qty.text = '${j['qty'] ?? 1}';
    price.text = '${j['unit_price'] ?? ''}';
    total.text = '${j['line_total'] ?? ''}';
  }
  Map<String, dynamic> toJson() => {
        'code': code.text.trim(),
        'name': name.text.trim(),
        'qty': num.tryParse(qty.text.trim()),
        'unit_price': num.tryParse(price.text.trim()),
        'line_total': num.tryParse(total.text.trim()),
        'product_id': productId,
      };
}

class ScanReceiptPage extends ConsumerStatefulWidget {
  const ScanReceiptPage({super.key});
  @override
  ConsumerState<ScanReceiptPage> createState() => _ScanState();
}

class _ScanState extends ConsumerState<ScanReceiptPage> {
  final supplier = TextEditingController();
  final vat = TextEditingController();
  final date = TextEditingController();
  final invoiceNo = TextEditingController();
  final statedSubtotal = TextEditingController();
  final statedVat = TextEditingController();
  final statedTotal = TextEditingController();
  final lines = <_Line>[];
  List<Map<String, dynamic>> products = [];
  bool inclusive = true, busy = false, accept = false, hasData = false;
  String? model, info;
  List<String> warnings = [];
  Map<String, dynamic>? done;

  num? _n(TextEditingController c) => num.tryParse(c.text.trim());

  Map<String, dynamic> _body() => {
        'supplier': supplier.text.trim(),
        'vat_number': vat.text.trim(),
        'date': date.text.trim(),
        'invoice_no': invoiceNo.text.trim(),
        'prices_include_vat': inclusive,
        'stated_subtotal': _n(statedSubtotal),
        'vat': _n(statedVat),
        'stated_total': _n(statedTotal),
        'accept_warnings': accept,
        'lines': [for (final l in lines) l.toJson()],
      };

  Future<void> _scan() async {
    final img = (await _pickImage().toDart).toDart;
    if (img.isEmpty) return;
    setState(() {
      busy = true;
      info = tr(context, 'Reading the receipt...', 'جاري قراءة الإيصال...');
      done = null;
      warnings = [];
    });
    try {
      final api = ref.read(apiProvider);
      try {
        final p = await api.get('/inventory/products', {'limit': '200'});
        products = [for (final x in p['items']) Map<String, dynamic>.from(x)];
      } catch (_) {
        products = []; // this role cannot read products: lines stay non-stock
      }
      final r = await api.post('/ai/receipt', {'image': img});
      final d = Map<String, dynamic>.from(r['data']);
      setState(() {
        model = '${r['model']}';
        supplier.text = '${d['supplier'] ?? ''}';
        vat.text = '${d['vat_number'] ?? ''}';
        date.text = '${d['date'] ?? ''}';
        invoiceNo.text = '${d['invoice_no'] ?? ''}';
        statedSubtotal.text = d['subtotal'] == null ? '' : '${d['subtotal']}';
        statedVat.text = d['vat'] == null ? '' : '${d['vat']}';
        statedTotal.text = d['total'] == null ? '' : '${d['total']}';
        lines
          ..clear()
          ..addAll([for (final l in (d['lines'] as List? ?? [])) _Line.from(Map<String, dynamic>.from(l))]);
        // Retail receipts print VAT-inclusive line prices. If the lines add up to the grand total, say so; if they add up to the subtotal, they are before VAT.
        final sum = lines.fold<num>(0, (a, l) => a + (num.tryParse(l.total.text) ?? 0));
        final tot = _n(statedTotal), sub = _n(statedSubtotal);
        if (tot != null && (sum - tot).abs() <= 0.05) inclusive = true;
        else if (sub != null && (sum - sub).abs() <= 0.05) inclusive = false;
        hasData = true;
        info = tr(context, 'Read by AI. Check every field before confirming.', 'قرأها الذكاء الاصطناعي. راجع كل حقل قبل التأكيد.');
      });
    } catch (e) {
      if (mounted) showError(context, e);
      setState(() => info = null);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> _check() async {
    try {
      final r = await ref.read(apiProvider).post('/purchasing/receipts/check', _body());
      setState(() {
        warnings = [for (final w in (r['warnings'] as List)) '$w'];
        info = '${tr(context, 'Subtotal', 'قبل الضريبة')} ${r['subtotal']}  |  VAT ${r['vat']}  |  ${tr(context, 'Total', 'الإجمالي')} ${r['total']}'
            '${r['supplier_exists'] == true ? '' : '  |  ${tr(context, 'New supplier will be created', 'سيتم إنشاء مورّد جديد')}'}'
            '${r['duplicate_of'] != null ? '  |  ${tr(context, 'Already entered as', 'أُدخلت سابقاً باسم')} ${r['duplicate_of']}' : ''}';
      });
    } catch (e) {
      if (mounted) showError(context, e);
    }
  }

  Future<void> _confirm() async {
    try {
      final r = await ref.read(apiProvider).post('/purchasing/receipts/confirm', _body());
      ref.read(refreshProvider.notifier).state++;
      setState(() {
        done = Map<String, dynamic>.from(r);
        hasData = false;
        warnings = [];
        accept = false;
        info = null;
      });
    } catch (e) {
      if (mounted) showError(context, e);
      await _check();
    }
  }

  Future<void> _copyCsv() async {
    final rows = [
      for (final l in lines) [l.code.text, l.name.text, l.qty.text, l.price.text, l.total.text]
    ];
    await Clipboard.setData(ClipboardData(text: encodeCsv(['code', 'name', 'qty', 'unit_price', 'line_total'], rows)));
    if (mounted) showOk(context, tr(context, 'Copied as CSV (paste into Excel)', 'تم النسخ كـ CSV (الصقه في Excel)'));
  }

  Widget _field(TextEditingController c, String label, {double width = 200, TextDirection? dir}) =>
      SizedBox(width: width, child: TextField(controller: c, textDirection: dir, decoration: InputDecoration(labelText: label, isDense: true)));

  @override
  Widget build(BuildContext context) {
    return PageFrame(
      title: tr(context, 'Scan a purchase receipt (AI)', 'مسح إيصال شراء (ذكاء اصطناعي)'),
      actions: [
        FilledButton.icon(
          onPressed: busy ? null : _scan,
          icon: const Icon(Icons.document_scanner_outlined, size: 18),
          label: Text(tr(context, 'Choose receipt photo', 'اختر صورة الإيصال')),
        ),
      ],
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        if (busy) const LinearProgressIndicator(),
        if (info != null) Padding(padding: const EdgeInsets.symmetric(vertical: 8), child: Text(info!, key: const Key('scan-info'))),
        if (done != null)
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Text(
                '${tr(context, 'Saved', 'تم الحفظ')}: ${done!['number']}  |  ${done!['vendor_name']}  |  ${tr(context, 'Total', 'الإجمالي')} ${done!['total']}'
                '${done!['vendor_created'] == true ? '  |  ${tr(context, 'New supplier created', 'تم إنشاء مورّد جديد')}' : ''}'
                '\n${tr(context, 'The vendor bill, VAT and stock were posted. Open Invoices to see the bill.', 'تم ترحيل فاتورة المورّد والضريبة والمخزون. افتح الفواتير لرؤيتها.')}',
                key: const Key('scan-done'),
              ),
            ),
          ),
        if (!hasData && done == null)
          Padding(
            padding: const EdgeInsets.only(top: 12),
            child: Text(tr(context, 'Take or choose a photo of a supplier receipt. The AI reads it, then you review and correct before anything is saved. AI reading is not always right: it may misread digits and often skips Arabic item names.',
                'التقط أو اختر صورة إيصال المورّد. يقرأها الذكاء الاصطناعي ثم تراجعها وتصححها قبل حفظ أي شيء. القراءة قد تخطئ في الأرقام وغالباً لا تقرأ أسماء الأصناف العربية.')),
          ),
        if (hasData) ...[
          Wrap(spacing: 12, runSpacing: 12, children: [
            _field(supplier, tr(context, 'Supplier', 'المورّد'), width: 260),
            _field(vat, tr(context, 'Supplier VAT number', 'الرقم الضريبي'), dir: TextDirection.ltr),
            _field(date, tr(context, 'Date (YYYY-MM-DD)', 'التاريخ (YYYY-MM-DD)'), width: 160, dir: TextDirection.ltr),
            _field(invoiceNo, tr(context, 'Invoice no.', 'رقم الفاتورة'), dir: TextDirection.ltr),
          ]),
          const SizedBox(height: 12),
          Card(
            clipBehavior: Clip.antiAlias,
            child: SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: Padding(
                padding: const EdgeInsets.all(8),
                child: Column(children: [
                  for (var i = 0; i < lines.length; i++)
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 4),
                      child: Row(children: [
                        SizedBox(width: 28, child: Text('${i + 1}')),
                        _field(lines[i].code, tr(context, 'Code', 'الرمز'), width: 150, dir: TextDirection.ltr),
                        const SizedBox(width: 8),
                        _field(lines[i].name, tr(context, 'Item', 'البند'), width: 200),
                        const SizedBox(width: 8),
                        _field(lines[i].qty, tr(context, 'Qty', 'الكمية'), width: 70),
                        const SizedBox(width: 8),
                        _field(lines[i].price, tr(context, 'Unit price', 'سعر الوحدة'), width: 100),
                        const SizedBox(width: 8),
                        _field(lines[i].total, tr(context, 'Line total', 'إجمالي البند'), width: 100),
                        const SizedBox(width: 8),
                        SizedBox(
                          width: 190,
                          child: DropdownButtonFormField<int?>(
                            isExpanded: true,
                            value: lines[i].productId,
                            decoration: InputDecoration(labelText: tr(context, 'Stock product', 'منتج المخزون'), isDense: true),
                            items: [
                              DropdownMenuItem<int?>(value: null, child: Text(tr(context, 'None (expense)', 'بدون (مصروف)'))),
                              for (final p in products) DropdownMenuItem<int?>(value: p['id'] as int, child: Text('${p['name']}')),
                            ],
                            onChanged: (v) => setState(() => lines[i].productId = v),
                          ),
                        ),
                        IconButton(tooltip: tr(context, 'Remove line', 'حذف السطر'), onPressed: () => setState(() => lines.removeAt(i)), icon: const Icon(Icons.close, size: 18)),
                      ]),
                    ),
                  Align(
                    alignment: AlignmentDirectional.centerStart,
                    child: TextButton.icon(onPressed: () => setState(() => lines.add(_Line())), icon: const Icon(Icons.add, size: 18), label: Text(tr(context, 'Add line', 'إضافة سطر'))),
                  ),
                ]),
              ),
            ),
          ),
          const SizedBox(height: 12),
          Wrap(spacing: 12, runSpacing: 12, crossAxisAlignment: WrapCrossAlignment.center, children: [
            _field(statedSubtotal, tr(context, 'Subtotal on receipt', 'المجموع قبل الضريبة (المطبوع)'), width: 220),
            _field(statedVat, tr(context, 'VAT on receipt', 'الضريبة (المطبوعة)'), width: 160),
            _field(statedTotal, tr(context, 'Total on receipt', 'الإجمالي (المطبوع)'), width: 180),
            FilterChip(
              label: Text(tr(context, 'Line prices include VAT', 'أسعار البنود شاملة الضريبة')),
              selected: inclusive,
              onSelected: (v) => setState(() => inclusive = v),
            ),
          ]),
          if (warnings.isNotEmpty)
            Card(
              color: Theme.of(context).colorScheme.errorContainer,
              child: Padding(
                padding: const EdgeInsets.all(12),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(tr(context, 'Mismatches found', 'تم العثور على اختلافات'), style: const TextStyle(fontWeight: FontWeight.w700)),
                  for (final w in warnings) Text('• $w', key: const Key('scan-warning')),
                  CheckboxListTile(
                    contentPadding: EdgeInsets.zero,
                    value: accept,
                    onChanged: (v) => setState(() => accept = v == true),
                    title: Text(tr(context, 'I checked the receipt and accept these differences', 'راجعت الإيصال وأقبل هذه الاختلافات')),
                  ),
                ]),
              ),
            ),
          const SizedBox(height: 12),
          Wrap(spacing: 8, runSpacing: 8, children: [
            OutlinedButton(onPressed: _check, child: Text(tr(context, 'Check totals', 'فحص المجاميع'))),
            OutlinedButton(onPressed: _copyCsv, child: Text(tr(context, 'Copy lines as CSV', 'نسخ البنود كـ CSV'))),
            FilledButton(onPressed: _confirm, child: Text(tr(context, 'Confirm and create bill', 'تأكيد وإنشاء الفاتورة'))),
          ]),
          if (model != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text('AI: $model', style: Theme.of(context).textTheme.bodySmall)),
        ],
      ]),
    );
  }
}
