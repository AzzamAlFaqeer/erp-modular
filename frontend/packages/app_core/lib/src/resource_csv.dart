import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'csv.dart';
import 'i18n.dart';
import 'models.dart';
import 'state.dart';
import 'widgets.dart';

/// CSV text for a resource: header = field names (the same names import reads), one row per record.
String resourceToCsv(ResourceMeta res, List<Map<String, dynamic>> items) {
  final names = ['id', for (final f in res.fields) f.name];
  return encodeCsv(names, [for (final it in items) [for (final n in names) it[n]]]);
}

/// Toolbar buttons added to every resource list: copy as CSV, and (for plain resources) paste-to-import.
List<Widget> csvToolbar(BuildContext context, WidgetRef ref, ResourceMeta res, String query) => [
      IconButton(
        tooltip: tr(context, 'Copy as CSV', 'نسخ كـ CSV'),
        icon: const Icon(Icons.copy_all_outlined),
        onPressed: () async {
          try {
            final r = await ref.read(apiProvider).get(res.path, {'limit': '500', if (query.isNotEmpty) 'q': query});
            final items = (r['items'] as List).cast<Map<String, dynamic>>();
            await Clipboard.setData(ClipboardData(text: resourceToCsv(res, items)));
            if (context.mounted) showOk(context, tr(context, 'Copied ${items.length} rows as CSV', 'تم نسخ ${items.length} صف بصيغة CSV'));
          } catch (e) {
            if (context.mounted) showError(context, e);
          }
        },
      ),
      if (res.canImport && !res.noCreate)
        OutlinedButton.icon(
          onPressed: () => showDialog(context: context, builder: (_) => CsvImportDialog(res)),
          icon: const Icon(Icons.upload_file_outlined, size: 18),
          label: Text(tr(context, 'Import CSV', 'استيراد CSV')),
        ),
    ];

class CsvImportDialog extends ConsumerStatefulWidget {
  final ResourceMeta res;
  const CsvImportDialog(this.res, {super.key});
  @override
  ConsumerState<CsvImportDialog> createState() => _CsvImportState();
}

class _CsvImportState extends ConsumerState<CsvImportDialog> {
  final ctrl = TextEditingController();
  String? error;
  bool busy = false;

  @override
  void dispose() {
    ctrl.dispose();
    super.dispose();
  }

  Future<void> _import() async {
    final rows = parseCsv(ctrl.text);
    if (rows.length < 2) {
      setState(() => error = tr(context, 'Paste a header row and at least one data row', 'ألصق صف العناوين وصفاً واحداً على الأقل'));
      return;
    }
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final r = await ref.read(apiProvider).post('${widget.res.path}/import', {'csv': ctrl.text});
      ref.read(refreshProvider.notifier).state++;
      if (!mounted) return;
      Navigator.pop(context);
      showOk(context, tr(context, 'Imported ${r['created']} rows', 'تم استيراد ${r['created']} صف'));
    } catch (e) {
      if (mounted) setState(() {
            busy = false;
            error = '$e'; // "Row N: ..." from the server; nothing was saved
          });
    }
  }

  @override
  Widget build(BuildContext context) {
    final cols = widget.res.fields.where((f) => !f.readOnly).map((f) => f.name).join(', ');
    return AlertDialog(
      title: Text(tr(context, 'Import CSV', 'استيراد CSV')),
      content: SizedBox(
        width: 560,
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(tr(context, 'First row = column names. All rows are checked like the form; if one fails nothing is saved.',
              'الصف الأول أسماء الأعمدة. تُفحص كل الصفوف كما في النموذج، وإذا فشل صف واحد لا يُحفظ شيء.'), style: Theme.of(context).textTheme.bodySmall),
          const SizedBox(height: 4),
          Text('${tr(context, 'Columns', 'الأعمدة')}: $cols', style: Theme.of(context).textTheme.bodySmall, textDirection: TextDirection.ltr),
          const SizedBox(height: 10),
          TextField(
            key: const Key('csv-input'),
            controller: ctrl,
            maxLines: 10,
            textDirection: TextDirection.ltr,
            decoration: const InputDecoration(border: OutlineInputBorder(), hintText: 'name,kind\nAli,customer'),
          ),
          if (error != null)
            Padding(
              padding: const EdgeInsets.only(top: 10),
              child: Text(error!, key: const Key('csv-error'), style: TextStyle(color: Theme.of(context).colorScheme.error, fontWeight: FontWeight.w600)),
            ),
        ]),
      ),
      actions: [
        TextButton(onPressed: busy ? null : () => Navigator.pop(context), child: Text(tr(context, 'Cancel', 'إلغاء'))),
        FilledButton(onPressed: busy ? null : _import, child: Text(tr(context, 'Import', 'استيراد'))),
      ],
    );
  }
}
