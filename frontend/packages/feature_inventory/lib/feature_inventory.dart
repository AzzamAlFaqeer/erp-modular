import 'package:app_core/app_core.dart';
import 'package:flutter/material.dart';

/// Inventory contributes the stock adjustment dialog (the ledger itself is read-only).
final inventoryFeature = FeatureModule('inventory', listToolbar: {
  '/inventory/stock': (context, ref, res) => OutlinedButton.icon(
        icon: const Icon(Icons.swap_horiz, size: 18),
        label: Text(tr(context, 'Transfer', 'تحويل بين المستودعات')),
        onPressed: () async {
          final api = ref.read(apiProvider);
          final products = await api.get('/inventory/products', {'limit': '200'});
          final whs = await api.get('/inventory/warehouses', {'limit': '50'});
          if (!context.mounted) return;
          int? pid, from, to;
          final qty = TextEditingController();
          DropdownButtonFormField<int> pick(BuildContext d, String label, List items, void Function(int?) on, String nameKey) => DropdownButtonFormField<int>(
                isExpanded: true,
                decoration: InputDecoration(labelText: label),
                items: [for (final i in items) DropdownMenuItem(value: i['id'] as int, child: Text('${i[nameKey]}'))],
                onChanged: on,
              );
          final ok = await showDialog<bool>(
            context: context,
            builder: (d) => StatefulBuilder(
              builder: (d, set) => AlertDialog(
                title: Text(tr(d, 'Transfer stock', 'تحويل مخزون')),
                content: SizedBox(
                  width: 360,
                  child: Column(mainAxisSize: MainAxisSize.min, children: [
                    pick(d, tr(d, 'Product', 'المنتج'), products['items'], (v) => set(() => pid = v), 'name'),
                    const SizedBox(height: 12),
                    pick(d, tr(d, 'From warehouse', 'من مستودع'), whs['items'], (v) => set(() => from = v), 'name'),
                    const SizedBox(height: 12),
                    pick(d, tr(d, 'To warehouse', 'إلى مستودع'), whs['items'], (v) => set(() => to = v), 'name'),
                    const SizedBox(height: 12),
                    TextField(controller: qty, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: tr(d, 'Quantity', 'الكمية'))),
                  ]),
                ),
                actions: [
                  TextButton(onPressed: () => Navigator.pop(d, false), child: Text(tr(d, 'Cancel', 'إلغاء'))),
                  FilledButton(onPressed: () => Navigator.pop(d, true), child: Text(tr(d, 'Transfer', 'تحويل'))),
                ],
              ),
            ),
          );
          if (ok != true || pid == null || from == null || to == null) return;
          try {
            await api.post('/inventory/transfer', {'product_id': pid, 'from_warehouse_id': from, 'to_warehouse_id': to, 'qty': num.tryParse(qty.text)});
            ref.read(refreshProvider.notifier).state++;
            if (context.mounted) showOk(context, tr(context, 'Transferred', 'تم التحويل'));
          } catch (e) {
            if (context.mounted) showError(context, e);
          }
        },
      ),
  '/inventory/products': (context, ref, res) => OutlinedButton.icon(
        icon: const Icon(Icons.tune, size: 18),
        label: Text(tr(context, 'Adjust stock', 'تسوية المخزون')),
        onPressed: () async {
          final products = await ref.read(apiProvider).get('/inventory/products', {'limit': '200'});
          if (!context.mounted) return;
          int? pid;
          final qty = TextEditingController();
          final note = TextEditingController();
          final ok = await showDialog<bool>(
            context: context,
            builder: (d) => StatefulBuilder(
              builder: (d, set) => AlertDialog(
                title: Text(tr(d, 'Adjust stock', 'تسوية المخزون')),
                content: SizedBox(
                  width: 360,
                  child: Column(mainAxisSize: MainAxisSize.min, children: [
                    DropdownButtonFormField<int>(
                      isExpanded: true,
                      decoration: InputDecoration(labelText: tr(d, 'Product', 'المنتج')),
                      items: [for (final p in products['items']) DropdownMenuItem(value: p['id'] as int, child: Text('${p['name']}'))],
                      onChanged: (v) => set(() => pid = v),
                    ),
                    const SizedBox(height: 12),
                    TextField(controller: qty, keyboardType: const TextInputType.numberWithOptions(signed: true), decoration: InputDecoration(labelText: tr(d, 'Quantity (+ or -)', 'الكمية (+ أو -)'))),
                    const SizedBox(height: 12),
                    TextField(controller: note, decoration: InputDecoration(labelText: tr(d, 'Note', 'ملاحظة'))),
                  ]),
                ),
                actions: [
                  TextButton(onPressed: () => Navigator.pop(d, false), child: Text(tr(d, 'Cancel', 'إلغاء'))),
                  FilledButton(onPressed: () => Navigator.pop(d, true), child: Text(tr(d, 'Apply', 'تطبيق'))),
                ],
              ),
            ),
          );
          if (ok != true || pid == null) return;
          try {
            await ref.read(apiProvider).post('/inventory/adjust', {'product_id': pid, 'qty': num.tryParse(qty.text), 'note': note.text});
            ref.read(refreshProvider.notifier).state++;
            if (context.mounted) showOk(context, tr(context, 'Stock adjusted', 'تمت التسوية'));
          } catch (e) {
            if (context.mounted) showError(context, e);
          }
        },
      ),
});
