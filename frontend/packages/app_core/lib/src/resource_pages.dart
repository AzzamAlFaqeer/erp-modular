import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'feature.dart';
import 'i18n.dart';
import 'models.dart';
import 'resource_csv.dart';
import 'state.dart';
import 'widgets.dart';

ResourceMeta? _resource(WidgetRef ref, String path) {
  final mods = ref.watch(metaProvider).valueOrNull ?? [];
  return findResource(mods, path);
}

String _title(Map<String, dynamic> rec) => (rec['number'] ?? rec['name'] ?? rec['title'] ?? rec['sku'] ?? '#${rec['id']}').toString();

// ------------------------------------------------------------------ list
final _listProvider = FutureProvider.autoDispose.family<Map<String, dynamic>, (String, String)>((ref, key) async {
  ref.watch(refreshProvider);
  final r = await ref.read(apiProvider).get(key.$1, {'limit': '100', if (key.$2.isNotEmpty) 'q': key.$2});
  return Map<String, dynamic>.from(r);
});

class ResourceListPage extends ConsumerStatefulWidget {
  final String path;
  const ResourceListPage(this.path, {super.key});
  @override
  ConsumerState<ResourceListPage> createState() => _ListState();
}

class _ListState extends ConsumerState<ResourceListPage> {
  String q = '';
  @override
  Widget build(BuildContext context) {
    final res = _resource(ref, widget.path);
    if (res == null) return const Center(child: CircularProgressIndicator());
    final ar = isAr(context);
    final data = ref.watch(_listProvider((widget.path, q)));
    final cols = res.fields.where((f) => f.list).toList();
    final toolbar = ref.watch(featuresProvider).map((f) => f.listToolbar[widget.path]).whereType<ListToolbarBuilder>();
    return PageFrame(
      title: res.label.of(ar),
      actions: [
        SizedBox(
          width: 240,
          child: TextField(
            decoration: InputDecoration(prefixIcon: const Icon(Icons.search, size: 20), hintText: tr(context, 'Search', 'بحث')),
            onSubmitted: (v) => setState(() => q = v.trim()),
          ),
        ),
        ...csvToolbar(context, ref, res, q),
        for (final t in toolbar) t(context, ref, res),
        if (!res.noCreate)
          FilledButton.icon(
            onPressed: () => ref.read(navProvider.notifier).push(NavEntry('form', widget.path)),
            icon: const Icon(Icons.add),
            label: Text(tr(context, 'New', 'جديد')),
          ),
      ],
      child: data.when(
        loading: () => const Padding(padding: EdgeInsets.all(40), child: Center(child: CircularProgressIndicator())),
        error: (e, _) => ErrorView(e, retry: () => ref.invalidate(_listProvider)),
        data: (d) {
          final items = (d['items'] as List).cast<Map<String, dynamic>>();
          if (items.isEmpty) {
            return Card(child: Padding(padding: const EdgeInsets.all(40), child: Center(child: Text(tr(context, 'Nothing here yet', 'لا توجد بيانات بعد')))));
          }
          return Card(
            clipBehavior: Clip.antiAlias,
            child: SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: ConstrainedBox(
                constraints: BoxConstraints(minWidth: MediaQuery.of(context).size.width > 1100 ? 1100 : 0),
                child: DataTable(
                  showCheckboxColumn: false,
                  headingRowHeight: 44,
                  columns: [for (final f in cols) DataColumn(label: Text(f.label.of(ar), style: const TextStyle(fontWeight: FontWeight.w700)))],
                  rows: [
                    for (final it in items)
                      DataRow(
                        onSelectChanged: (_) => ref.read(navProvider.notifier).push(NavEntry('detail', widget.path, it['id'])),
                        cells: [for (final f in cols) DataCell(cellFor(context, f, it[f.name]))],
                      ),
                  ],
                ),
              ),
            ),
          );
        },
      ),
    );
  }
}

// ------------------------------------------------------------------ detail
final _recordProvider = FutureProvider.autoDispose.family<Map<String, dynamic>, (String, int)>((ref, k) async {
  ref.watch(refreshProvider);
  return Map<String, dynamic>.from(await ref.read(apiProvider).get('${k.$1}/${k.$2}'));
});

const _lockedStatuses = {'confirmed', 'paid', 'cancelled', 'ordered', 'received', 'approved', 'rejected'};

/// One-field dialog; returns the trimmed text (may be empty) or null when cancelled.
Future<String?> _askValue(BuildContext context, String title, String label) {
  final c = TextEditingController();
  return showDialog<String>(
    context: context,
    builder: (d) => AlertDialog(
      title: Text(title),
      content: TextField(
        key: const Key('prompt-input'),
        controller: c,
        autofocus: true,
        keyboardType: const TextInputType.numberWithOptions(decimal: true),
        decoration: InputDecoration(labelText: label),
        onSubmitted: (_) => Navigator.pop(d, c.text.trim()),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.pop(d), child: Text(tr(d, 'Cancel', 'إلغاء'))),
        FilledButton(onPressed: () => Navigator.pop(d, c.text.trim()), child: Text(tr(d, 'Confirm', 'تأكيد'))),
      ],
    ),
  );
}

class ResourceDetailPage extends ConsumerWidget {
  final String path;
  final int id;
  const ResourceDetailPage(this.path, this.id, {super.key});

  Future<void> _run(BuildContext context, WidgetRef ref, ActionMeta a) async {
    final ar = isAr(context);
    if (a.confirm) {
      final ok = await showDialog<bool>(
        context: context,
        builder: (c) => AlertDialog(
          title: Text(a.label.of(ar)),
          content: Text(tr(c, 'Are you sure?', 'هل أنت متأكد؟')),
          actions: [
            TextButton(onPressed: () => Navigator.pop(c, false), child: Text(tr(c, 'No', 'لا'))),
            FilledButton(onPressed: () => Navigator.pop(c, true), child: Text(tr(c, 'Yes', 'نعم'))),
          ],
        ),
      );
      if (ok != true) return;
    }
    Map<String, dynamic>? body;
    if (a.promptField != null) {
      final text = await _askValue(context, a.label.of(ar), a.promptLabel!.of(ar));
      if (text == null) return; // cancelled
      if (text.isNotEmpty) body = {a.promptField!: num.tryParse(text) ?? text};
    }
    try {
      await ref.read(apiProvider).post(a.path.replaceAll(':id', '$id'), body);
      ref.read(refreshProvider.notifier).state++;
      if (context.mounted) showOk(context, tr(context, 'Done', 'تم'));
    } catch (e) {
      if (context.mounted) showError(context, e);
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final res = _resource(ref, path);
    final rec = ref.watch(_recordProvider((path, id)));
    if (res == null) return const Center(child: CircularProgressIndicator());
    final ar = isAr(context);
    return rec.when(
      loading: () => const Center(child: CircularProgressIndicator()),
      error: (e, _) => ErrorView(e),
      data: (r) {
        final status = r['status']?.toString();
        final statusField = res.fields.where((f) => f.name == 'status').firstOrNull;
        final canEdit = !res.noCreate && !_lockedStatuses.contains(status);
        final shown = res.fields.where((f) => f.name != 'number' || true).toList();
        final lines = (r['lines'] as List?)?.cast<Map<String, dynamic>>() ?? [];
        return PageFrame(
          title: '${res.label.of(ar)}  ${_title(r)}',
          actions: [
            if (statusField != null && status != null) cellFor(context, statusField, status),
            for (final a in res.actions.where((a) => a.visibleFor(r)))
              a.style == 'danger'
                  ? OutlinedButton(
                      style: OutlinedButton.styleFrom(foregroundColor: Theme.of(context).colorScheme.error),
                      onPressed: () => _run(context, ref, a),
                      child: Text(a.label.of(ar)))
                  : FilledButton(onPressed: () => _run(context, ref, a), child: Text(a.label.of(ar))),
            for (final b in ref.watch(featuresProvider).map((f) => f.recordActions[path]).whereType<RecordActionBuilder>()) b(context, ref, res, r),
            if (canEdit)
              OutlinedButton.icon(
                onPressed: () => ref.read(navProvider.notifier).push(NavEntry('form', path, id)),
                icon: const Icon(Icons.edit_outlined, size: 18),
                label: Text(tr(context, 'Edit', 'تعديل')),
              ),
            if (canEdit && !res.noDelete)
              IconButton(
                tooltip: tr(context, 'Delete', 'حذف'),
                onPressed: () async {
                  try {
                    await ref.read(apiProvider).delete('$path/$id');
                    ref.read(refreshProvider.notifier).state++;
                    ref.read(navProvider.notifier).pop();
                  } catch (e) {
                    if (context.mounted) showError(context, e);
                  }
                },
                icon: const Icon(Icons.delete_outline),
              ),
          ],
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Card(
              child: Padding(
                padding: const EdgeInsets.all(20),
                child: Wrap(spacing: 40, runSpacing: 18, children: [
                  for (final f in shown)
                    if (f.name != 'status')
                      SizedBox(
                        width: 220,
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Text(f.label.of(ar), style: Theme.of(context).textTheme.bodySmall?.copyWith(color: Theme.of(context).colorScheme.outline)),
                          const SizedBox(height: 4),
                          cellFor(context, f, r[f.name]),
                        ]),
                      ),
                ]),
              ),
            ),
            if (res.hasLines) ...[
              const SizedBox(height: 16),
              Card(
                clipBehavior: Clip.antiAlias,
                child: SingleChildScrollView(
                  scrollDirection: Axis.horizontal,
                  child: DataTable(
                    columns: [for (final f in res.lineFields) DataColumn(label: Text(f.label.of(ar), style: const TextStyle(fontWeight: FontWeight.w700)))],
                    rows: [for (final l in lines) DataRow(cells: [for (final f in res.lineFields) DataCell(cellFor(context, f, l[f.name]))])],
                  ),
                ),
              ),
            ],
          ]),
        );
      },
    );
  }
}

// ------------------------------------------------------------------ form
class ResourceFormPage extends ConsumerStatefulWidget {
  final String path;
  final int? id;
  const ResourceFormPage(this.path, this.id, {super.key});
  @override
  ConsumerState<ResourceFormPage> createState() => _FormState();
}

class _FormState extends ConsumerState<ResourceFormPage> {
  final Map<String, dynamic> values = {};
  final List<Map<String, dynamic>> lines = [];
  bool loaded = false, saving = false;

  @override
  void initState() {
    super.initState();
    _load(); // never from build: setState during build left the spinner running forever
  }

  Future<void> _load() async {
    final mods = await ref.read(metaProvider.future);
    if (widget.id == null) {
      // New record: seed the schema defaults so dropdowns start selected and required enums are sent.
      for (final f in findResource(mods, widget.path)?.fields ?? <FieldMeta>[]) {
        if (!f.readOnly && f.defaultValue != null) values[f.name] = f.defaultValue;
      }
    } else {
      final r = Map<String, dynamic>.from(await ref.read(apiProvider).get('${widget.path}/${widget.id}'));
      values.addAll(r);
      for (final l in (r['lines'] as List? ?? [])) {
        lines.add(Map<String, dynamic>.from(l));
      }
    }
    if (mounted) setState(() => loaded = true);
  }

  @override
  Widget build(BuildContext context) {
    final res = _resource(ref, widget.path);
    if (res == null || !loaded) return const Center(child: CircularProgressIndicator());
    final ar = isAr(context);
    final editable = res.fields.where((f) => !f.readOnly).toList();
    return PageFrame(
      title: '${widget.id == null ? tr(context, 'New', 'جديد') : tr(context, 'Edit', 'تعديل')} ${res.label.of(ar)}',
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Card(
          child: Padding(
            padding: const EdgeInsets.all(20),
            child: Wrap(spacing: 16, runSpacing: 16, children: [
              for (final f in editable)
                SizedBox(width: f.type == 'text' ? 460 : 280, child: _input(context, f, values, ar)),
            ]),
          ),
        ),
        if (res.hasLines) ...[
          const SizedBox(height: 16),
          _linesEditor(context, res, ar),
        ],
        const SizedBox(height: 16),
        Row(children: [
          FilledButton.icon(
            onPressed: saving ? null : () => _save(res),
            icon: saving ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Icons.check),
            label: Text(tr(context, 'Save', 'حفظ')),
          ),
          const SizedBox(width: 8),
          TextButton(onPressed: () => ref.read(navProvider.notifier).pop(), child: Text(tr(context, 'Cancel', 'إلغاء'))),
        ]),
      ]),
    );
  }

  Future<void> _save(ResourceMeta res) async {
    setState(() => saving = true);
    try {
      final body = <String, dynamic>{for (final f in res.fields.where((f) => !f.readOnly)) f.name: values[f.name]};
      if (res.hasLines) body['lines'] = lines;
      final api = ref.read(apiProvider);
      final saved = widget.id == null ? await api.post(widget.path, body) : await api.put('${widget.path}/${widget.id}', body);
      ref.read(refreshProvider.notifier).state++;
      final nav = ref.read(navProvider.notifier);
      nav.pop();
      if (widget.id == null) nav.push(NavEntry('detail', widget.path, saved['id']));
      if (mounted) showOk(context, tr(context, 'Saved', 'تم الحفظ'));
    } catch (e) {
      if (mounted) {
        setState(() => saving = false);
        showError(context, e);
      }
    }
  }

  Widget _input(BuildContext context, FieldMeta f, Map<String, dynamic> target, bool ar, {bool compact = false}) {
    final label = f.label.of(ar) + (f.required ? ' *' : '');
    final deco = InputDecoration(labelText: compact ? null : label, hintText: compact ? label : null);
    switch (f.type) {
      case 'enum':
        return DropdownButtonFormField<String>(
          value: target[f.name] as String?,
          decoration: deco,
          items: [for (final o in f.options) DropdownMenuItem(value: o.value, child: Text(o.label.of(ar)))],
          onChanged: (v) => setState(() => target[f.name] = v),
        );
      case 'ref':
        final rows = ref.watch(refRowsProvider(RefKey(f.ref!.path, f.ref!.filter)));
        return rows.when(
          loading: () => InputDecorator(decoration: deco, child: const SizedBox(height: 18, child: LinearProgressIndicator())),
          error: (e, _) => InputDecorator(decoration: deco, child: Text('$e')),
          data: (r) => DropdownButtonFormField<int>(
            value: r.any((x) => x['id'] == target[f.name]) ? target[f.name] as int? : null,
            isExpanded: true,
            decoration: deco,
            items: [for (final x in r) DropdownMenuItem(value: x['id'] as int, child: Text('${x[f.ref!.label]}', overflow: TextOverflow.ellipsis))],
            onChanged: (v) => setState(() => target[f.name] = v),
          ),
        );
      case 'date':
        final cur = target[f.name]?.toString() ?? '';
        return TextFormField(
          key: ValueKey('${f.name}$cur'),
          initialValue: cur,
          readOnly: true,
          decoration: deco.copyWith(suffixIcon: const Icon(Icons.calendar_today, size: 18)),
          onTap: () async {
            final d = await showDatePicker(
              context: context,
              initialDate: DateTime.tryParse(cur) ?? DateTime.now(),
              firstDate: DateTime(2000),
              lastDate: DateTime(2100),
            );
            if (d != null) setState(() => target[f.name] = d.toIso8601String().substring(0, 10));
          },
        );
      case 'int':
      case 'number':
      case 'money':
        return TextFormField(
          initialValue: target[f.name]?.toString() ?? '',
          keyboardType: const TextInputType.numberWithOptions(decimal: true),
          decoration: deco,
          onChanged: (v) => target[f.name] = v.trim().isEmpty ? null : num.tryParse(v),
        );
      case 'bool':
        return SwitchListTile(title: Text(label), value: target[f.name] == 1 || target[f.name] == true, onChanged: (v) => setState(() => target[f.name] = v));
      default:
        return TextFormField(
          initialValue: target[f.name]?.toString() ?? '',
          maxLines: f.type == 'text' ? 3 : 1,
          decoration: deco,
          onChanged: (v) => target[f.name] = v,
        );
    }
  }

  Widget _linesEditor(BuildContext context, ResourceMeta res, bool ar) {
    final editFields = res.lineFields.where((f) => f.name != 'name' && f.name != 'line_total').toList();
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(tr(context, 'Lines', 'البنود'), style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700)),
          const SizedBox(height: 12),
          for (var i = 0; i < lines.length; i++)
            Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: Wrap(spacing: 12, runSpacing: 10, crossAxisAlignment: WrapCrossAlignment.center, children: [
                for (final f in editFields) SizedBox(width: f.type == 'ref' ? 300 : 140, child: _input(context, f, lines[i], ar, compact: false)),
                IconButton(onPressed: () => setState(() => lines.removeAt(i)), icon: const Icon(Icons.close), tooltip: tr(context, 'Remove', 'حذف')),
              ]),
            ),
          OutlinedButton.icon(
            onPressed: () => setState(() => lines.add({'qty': 1})),
            icon: const Icon(Icons.add, size: 18),
            label: Text(tr(context, 'Add line', 'إضافة بند')),
          ),
          Padding(
            padding: const EdgeInsets.only(top: 8),
            child: Text(tr(context, 'Leave the unit price empty to use the product price. VAT 15% is added on save.', 'اترك سعر الوحدة فارغاً لاستخدام سعر المنتج. تُضاف ضريبة 15% عند الحفظ.'),
                style: Theme.of(context).textTheme.bodySmall),
          ),
        ]),
      ),
    );
  }
}
