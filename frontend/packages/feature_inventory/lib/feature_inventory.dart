import 'package:app_core/app_core.dart';
import 'package:flutter/material.dart';

/// Inventory contributes the stock adjustment dialog (the ledger itself is read-only).
final inventoryFeature = FeatureModule('inventory', listToolbar: {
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
