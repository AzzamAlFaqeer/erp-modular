import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'feature.dart';
import 'i18n.dart';
import 'models.dart';
import 'resource_pages.dart';
import 'state.dart';
import 'widgets.dart';

class Shell extends ConsumerWidget {
  const Shell({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final wide = MediaQuery.of(context).size.width >= 900;
    final nav = ref.watch(navProvider);
    final user = ref.watch(authProvider).user;
    final meta = ref.watch(metaProvider);
    final ar = isAr(context);
    final sidebar = _Sidebar(modules: meta.valueOrNull ?? [], onPick: () {
      if (!wide) Navigator.of(context).maybePop();
    });
    return Scaffold(
      drawer: wide ? null : Drawer(child: sidebar),
      appBar: AppBar(
        leading: nav.length > 1
            ? IconButton(icon: const Icon(Icons.arrow_back), onPressed: () => ref.read(navProvider.notifier).pop())
            : null,
        title: Text(tr(context, 'Modular ERP', 'نظام ERP المتكامل')),
        actions: [
          IconButton(
            tooltip: tr(context, 'Language', 'اللغة'),
            icon: const Icon(Icons.translate),
            onPressed: () => ref.read(localeProvider.notifier).state = Locale(ar ? 'en' : 'ar'),
          ),
          IconButton(
            tooltip: tr(context, 'Theme', 'المظهر'),
            icon: Icon(Theme.of(context).brightness == Brightness.dark ? Icons.light_mode_outlined : Icons.dark_mode_outlined),
            onPressed: () => ref.read(themeModeProvider.notifier).state =
                Theme.of(context).brightness == Brightness.dark ? ThemeMode.light : ThemeMode.dark,
          ),
          PopupMenuButton<String>(
            icon: CircleAvatar(radius: 15, child: Text((user?.name ?? '?').characters.first)),
            itemBuilder: (_) => [
              PopupMenuItem(enabled: false, child: Text('${user?.name}\n${user?.role}')),
              PopupMenuItem(value: 'out', child: Text(tr(context, 'Sign out', 'تسجيل الخروج'))),
            ],
            onSelected: (_) => ref.read(authProvider.notifier).logout(),
          ),
          const SizedBox(width: 8),
        ],
      ),
      body: Row(children: [
        if (wide) SizedBox(width: 250, child: sidebar),
        Expanded(child: _Body(entry: nav.last)),
      ]),
    );
  }
}

class _Body extends ConsumerWidget {
  final NavEntry entry;
  const _Body({required this.entry});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    switch (entry.kind) {
      case 'home':
        return const DashboardPage();
      case 'custom':
        for (final f in ref.watch(featuresProvider)) {
          final b = f.pages[entry.path];
          if (b != null) return b(context);
        }
        return const Center(child: Text('Page not found'));
      case 'detail':
        return ResourceDetailPage(entry.path, entry.id!, key: ValueKey('d${entry.path}${entry.id}'));
      case 'form':
        return ResourceFormPage(entry.path, entry.id, key: ValueKey('f${entry.path}${entry.id}'));
      default:
        return ResourceListPage(entry.path, key: ValueKey('l${entry.path}'));
    }
  }
}

class _Sidebar extends ConsumerWidget {
  final List<ModuleMeta> modules;
  final VoidCallback onPick;
  const _Sidebar({required this.modules, required this.onPick});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final ar = isAr(context);
    final current = ref.watch(navProvider).first;
    final features = ref.watch(featuresProvider);
    bool isCustom(String path) => features.any((f) => f.pages.containsKey(path));
    Widget item(IconData icon, String text, String path, bool custom) {
      final sel = current.path == path;
      return ListTile(
        dense: true,
        selected: sel,
        selectedTileColor: Theme.of(context).colorScheme.primaryContainer.withOpacity(.6),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
        leading: Icon(icon, size: 20),
        title: Text(text),
        onTap: () {
          ref.read(navProvider.notifier).reset(NavEntry(path == '/' ? 'home' : (custom ? 'custom' : 'list'), path));
          onPick();
        },
      );
    }

    return Container(
      color: Theme.of(context).colorScheme.surface,
      child: ListView(padding: const EdgeInsets.all(10), children: [
        item(Icons.dashboard_outlined, tr(context, 'Dashboard', 'لوحة التحكم'), '/', false),
        for (final m in modules) ...[
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 18, 12, 6),
            child: Text(m.label.of(ar), style: Theme.of(context).textTheme.labelMedium?.copyWith(color: Theme.of(context).colorScheme.outline, fontWeight: FontWeight.w700)),
          ),
          for (final mi in m.menu) item(iconFor(mi.icon), mi.label.of(ar), mi.path, isCustom(mi.path)),
        ],
      ]),
    );
  }
}

class DashboardPage extends ConsumerWidget {
  const DashboardPage({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    ref.watch(refreshProvider);
    final k = ref.watch(kpisProvider);
    final user = ref.watch(authProvider).user;
    return PageFrame(
      title: '${tr(context, 'Welcome', 'أهلاً')} ${user?.name ?? ''}',
      child: k.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (e, _) => ErrorView(e, retry: () => ref.invalidate(kpisProvider)),
        data: (list) => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          for (final g in _groupKpis(list)) ...[
            Padding(
              padding: const EdgeInsets.only(top: 14, bottom: 8),
              child: Text(_sectionTitle(context, g.key), style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.bold)),
            ),
            Wrap(spacing: 14, runSpacing: 14, children: [for (final x in g.value) KpiCard(x)]),
          ],
          const SizedBox(height: 12),
          for (final f in ref.watch(featuresProvider)) for (final b in f.dashboard) b(context),
        ]),
      ),
    );
  }
}

/// KPIs arrive as "module.name"; the dashboard shows one titled section per module, in the order they arrive.
List<MapEntry<String, List<Kpi>>> _groupKpis(List<Kpi> list) {
  final m = <String, List<Kpi>>{};
  for (final k in list) {
    m.putIfAbsent(k.key.split('.').first, () => []).add(k);
  }
  return m.entries.toList();
}

String _sectionTitle(BuildContext c, String k) => switch (k) {
      'acc' => tr(c, 'Accounting', 'المحاسبة'),
      'inv' => tr(c, 'Inventory', 'المخزون'),
      'sal' => tr(c, 'Sales', 'المبيعات'),
      'pur' => tr(c, 'Purchasing', 'المشتريات'),
      'hr' => tr(c, 'Human resources', 'الموارد البشرية'),
      'crm' => tr(c, 'Customers', 'العملاء'),
      _ => k,
    };
