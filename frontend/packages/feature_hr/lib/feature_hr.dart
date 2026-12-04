import 'package:app_core/app_core.dart';
import 'package:flutter/material.dart';

/// HR contributes one thing the generic screens cannot: running payroll for a month.
final hrFeature = FeatureModule('hr', listToolbar: {
  '/hr/payroll': (context, ref, res) => FilledButton.tonalIcon(
        icon: const Icon(Icons.play_arrow),
        label: Text(tr(context, 'Run payroll', 'تشغيل الرواتب')),
        onPressed: () async {
          final now = DateTime.now();
          final c = TextEditingController(text: '${now.year}-${now.month.toString().padLeft(2, '0')}');
          final ok = await showDialog<bool>(
            context: context,
            builder: (d) => AlertDialog(
              title: Text(tr(d, 'Run payroll', 'تشغيل الرواتب')),
              content: TextField(controller: c, decoration: InputDecoration(labelText: tr(d, 'Period (YYYY-MM)', 'الفترة (YYYY-MM)'))),
              actions: [
                TextButton(onPressed: () => Navigator.pop(d, false), child: Text(tr(d, 'Cancel', 'إلغاء'))),
                FilledButton(onPressed: () => Navigator.pop(d, true), child: Text(tr(d, 'Run', 'تشغيل'))),
              ],
            ),
          );
          if (ok != true) return;
          try {
            await ref.read(apiProvider).post('/hr/payroll/run', {'period': c.text.trim()});
            ref.read(refreshProvider.notifier).state++;
            if (context.mounted) showOk(context, tr(context, 'Payroll posted to accounting', 'تم ترحيل الرواتب إلى المحاسبة'));
          } catch (e) {
            if (context.mounted) showError(context, e);
          }
        },
      ),
});
