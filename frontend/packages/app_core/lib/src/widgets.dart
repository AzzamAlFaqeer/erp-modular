import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'api.dart';
import 'i18n.dart';
import 'models.dart';
import 'state.dart';

IconData iconFor(String name) => switch (name) {
      'inventory' => Icons.inventory_2_outlined,
      'swap' => Icons.swap_horiz,
      'people' => Icons.groups_outlined,
      'handshake' => Icons.handshake_outlined,
      'receipt' => Icons.receipt_long_outlined,
      'cart' => Icons.shopping_cart_outlined,
      'store' => Icons.storefront_outlined,
      'invoice' => Icons.description_outlined,
      'book' => Icons.menu_book_outlined,
      'account' => Icons.account_tree_outlined,
      'chart' => Icons.insights_outlined,
      'badge' => Icons.badge_outlined,
      'apartment' => Icons.apartment_outlined,
      'beach' => Icons.beach_access_outlined,
      'payments' => Icons.payments_outlined,
      'wallet' => Icons.account_balance_wallet_outlined,
      'warning' => Icons.warning_amber_rounded,
      'edit' => Icons.edit_note,
      'camera' => Icons.document_scanner_outlined,
      _ => Icons.circle_outlined,
    };

Color statusColor(String v) => switch (v) {
      'paid' || 'received' || 'approved' || 'active' || 'won' || 'customer' || 'in' => const Color(0xFF16A34A),
      'confirmed' || 'ordered' || 'proposal' || 'negotiation' || 'out' => const Color(0xFF2563EB),
      'draft' || 'new' || 'lead' || 'adjust' => const Color(0xFF64748B),
      'open' || 'pending' || 'partial' => const Color(0xFFD97706),
      'cancelled' || 'rejected' || 'lost' || 'terminated' => const Color(0xFFDC2626),
      _ => const Color(0xFF64748B),
    };

class StatusChip extends StatelessWidget {
  final String text, value;
  const StatusChip(this.text, this.value, {super.key});
  @override
  Widget build(BuildContext context) {
    final c = statusColor(value);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 3),
      decoration: BoxDecoration(color: c.withOpacity(.12), borderRadius: BorderRadius.circular(20)),
      child: Text(text, style: TextStyle(color: c, fontSize: 12.5, fontWeight: FontWeight.w600)),
    );
  }
}

class KpiCard extends StatelessWidget {
  final Kpi kpi;
  const KpiCard(this.kpi, {super.key});
  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final v = kpi.format == 'money' ? money(kpi.value, context) : intFmt(kpi.value);
    return SizedBox(
      width: 250,
      child: Card(
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Row(children: [
            Container(
              padding: const EdgeInsets.all(10),
              decoration: BoxDecoration(color: cs.primaryContainer, borderRadius: BorderRadius.circular(12)),
              child: Icon(iconFor(kpi.icon), color: cs.onPrimaryContainer),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(kpi.label.of(isAr(context)), style: Theme.of(context).textTheme.bodySmall, maxLines: 2),
                const SizedBox(height: 4),
                Text(v, style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700)),
              ]),
            ),
          ]),
        ),
      ),
    );
  }
}

/// Shows the name of a referenced row instead of its id.
class RefText extends ConsumerWidget {
  final RefDef def;
  final dynamic id;
  const RefText(this.def, this.id, {super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    if (id == null) return const Text('-');
    final rows = ref.watch(refRowsProvider(RefKey(def.path, {})));
    return Text(rows.maybeWhen(
      data: (r) => (r.where((x) => x['id'] == id).firstOrNull?[def.label] ?? '#$id').toString(),
      orElse: () => '...',
    ));
  }
}

/// One formatter for every field type, so lists, details and lines look the same.
Widget cellFor(BuildContext context, FieldMeta f, dynamic v) {
  final ar = isAr(context);
  if (v == null || v == '') return const Text('-');
  switch (f.type) {
    case 'money':
      return Text(money(v as num, context));
    case 'number':
    case 'int':
      return Text(intFmt(v as num));
    case 'bool':
      return Icon(v == 1 || v == true ? Icons.check_circle : Icons.cancel_outlined, size: 18);
    case 'enum':
      final o = f.options.where((o) => o.value == v).firstOrNull;
      return StatusChip(o?.label.of(ar) ?? '$v', '$v');
    case 'ref':
      return f.ref == null ? Text('$v') : RefText(f.ref!, v);
    default:
      return Text('$v');
  }
}

void showError(BuildContext context, Object e) {
  final msg = e is ApiError ? e.message : '$e';
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(msg), backgroundColor: Theme.of(context).colorScheme.error, behavior: SnackBarBehavior.floating));
}

void showOk(BuildContext context, String msg) {
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(msg), behavior: SnackBarBehavior.floating));
}

class ErrorView extends StatelessWidget {
  final Object error;
  final VoidCallback? retry;
  const ErrorView(this.error, {super.key, this.retry});
  @override
  Widget build(BuildContext context) => Center(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Icon(Icons.error_outline, color: Theme.of(context).colorScheme.error, size: 40),
          const SizedBox(height: 8),
          Text('$error'),
          if (retry != null) TextButton(onPressed: retry, child: Text(tr(context, 'Retry', 'إعادة المحاولة'))),
        ]),
      );
}

/// Standard page frame: constrained width, title row, optional trailing widgets.
class PageFrame extends StatelessWidget {
  final String title;
  final List<Widget> actions;
  final Widget child;
  final bool scroll;
  const PageFrame({super.key, required this.title, required this.child, this.actions = const [], this.scroll = true});
  @override
  Widget build(BuildContext context) {
    final body = Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Wrap(spacing: 8, runSpacing: 8, crossAxisAlignment: WrapCrossAlignment.center, children: [
        Text(title, style: Theme.of(context).textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.w700)),
        ...actions,
      ]),
      const SizedBox(height: 16),
      child,
    ]);
    return Align(
      alignment: AlignmentDirectional.topStart,
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 1200),
        child: scroll ? SingleChildScrollView(padding: const EdgeInsets.all(20), child: body) : Padding(padding: const EdgeInsets.all(20), child: body),
      ),
    );
  }
}
