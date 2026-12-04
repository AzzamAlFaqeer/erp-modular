import 'package:app_core/app_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

/// Last weeks of net sales and net profit from the journal-based weekly report.
final weeklyRowsProvider = FutureProvider.autoDispose<List<Map<String, dynamic>>>((ref) async {
  ref.watch(refreshProvider);
  final r = await ref.read(apiProvider).get('/accounting/reports/periodic', {'by': 'week'});
  final rows = (r['rows'] as List).cast<Map<String, dynamic>>();
  return rows.length > 8 ? rows.sublist(rows.length - 8) : rows;
});

/// Dashboard card. Shown only when the user can read accounting reports (module present in /meta) and there is data.
class WeeklyChartCard extends ConsumerWidget {
  const WeeklyChartCard({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final mods = ref.watch(metaProvider).valueOrNull ?? [];
    if (!mods.any((m) => m.name == 'accounting')) return const SizedBox.shrink();
    final rows = ref.watch(weeklyRowsProvider).valueOrNull ?? [];
    if (rows.isEmpty) return const SizedBox.shrink();
    final cs = Theme.of(context).colorScheme;
    final sales = Colors.blue.shade600, profit = Colors.green.shade600;
    return Padding(
      padding: const EdgeInsets.only(top: 18),
      child: Card(
        key: const Key('weekly-chart'),
        child: Padding(
          padding: const EdgeInsets.all(18),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(tr(context, 'Weekly net sales and net profit', 'صافي المبيعات وصافي الربح أسبوعياً'),
                style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700)),
            const SizedBox(height: 8),
            Wrap(spacing: 16, children: [
              _Legend(sales, tr(context, 'Net sales', 'صافي المبيعات')),
              _Legend(profit, tr(context, 'Net profit', 'صافي الربح')),
            ]),
            const SizedBox(height: 12),
            SizedBox(
              height: 220,
              child: Directionality(
                textDirection: TextDirection.ltr,
                child: CustomPaint(
                  size: Size.infinite,
                  painter: WeeklyBarPainter(
                    labels: [for (final r in rows) '${r['period']}'.replaceFirst(RegExp(r'^\d{4}-'), '')],
                    a: [for (final r in rows) (r['netSales'] as num).toDouble()],
                    b: [for (final r in rows) (r['netProfit'] as num).toDouble()],
                    colorA: sales,
                    colorB: profit,
                    axis: cs.outlineVariant,
                    text: cs.onSurface,
                  ),
                ),
              ),
            ),
          ]),
        ),
      ),
    );
  }
}

class _Legend extends StatelessWidget {
  final Color c;
  final String t;
  const _Legend(this.c, this.t);
  @override
  Widget build(BuildContext context) =>
      Row(mainAxisSize: MainAxisSize.min, children: [Container(width: 12, height: 12, color: c), const SizedBox(width: 6), Text(t)]);
}

/// Grouped bars (two series per week) with a zero line; handles negative profit.
class WeeklyBarPainter extends CustomPainter {
  final List<String> labels;
  final List<double> a, b;
  final Color colorA, colorB, axis, text;
  WeeklyBarPainter({required this.labels, required this.a, required this.b, required this.colorA, required this.colorB, required this.axis, required this.text});

  void _label(Canvas c, String s, Offset at, {bool center = true}) {
    final tp = TextPainter(text: TextSpan(text: s, style: TextStyle(fontSize: 11, color: text)), textDirection: TextDirection.ltr)..layout();
    c.save();
    tp.paint(c, center ? at - Offset(tp.width / 2, 0) : at);
    c.restore();
  }

  @override
  void paint(Canvas canvas, Size size) {
    final all = [...a, ...b, 0.0];
    final maxV = all.reduce((x, y) => x > y ? x : y), minV = all.reduce((x, y) => x < y ? x : y);
    final span = (maxV - minV) == 0 ? 1.0 : (maxV - minV);
    const top = 16.0, bottom = 22.0;
    final h = size.height - top - bottom;
    double y(double v) => top + (maxV - v) / span * h;
    final zero = y(0);
    canvas.drawLine(Offset(0, zero), Offset(size.width, zero), Paint()..color = axis..strokeWidth = 1);
    final slot = size.width / labels.length;
    final bw = (slot * 0.28).clamp(6.0, 36.0);
    for (var i = 0; i < labels.length; i++) {
      final cx = slot * i + slot / 2;
      for (final (j, v) in [(0, a[i]), (1, b[i])]) {
        final x = cx + (j == 0 ? -bw - 1 : 1);
        final r = Rect.fromLTRB(x, v >= 0 ? y(v) : zero, x + bw, v >= 0 ? zero : y(v));
        canvas.drawRRect(RRect.fromRectAndRadius(r, const Radius.circular(3)), Paint()..color = j == 0 ? colorA : colorB);
        _label(canvas, v.abs() >= 1000 ? '${(v / 1000).toStringAsFixed(1)}k' : v.toStringAsFixed(0), Offset(x + bw / 2, (v >= 0 ? y(v) : y(v) + 0) - (v >= 0 ? 14 : -2)));
      }
      _label(canvas, labels[i], Offset(cx, size.height - 16));
    }
  }

  @override
  bool shouldRepaint(WeeklyBarPainter o) => o.a != a || o.b != b || o.labels != labels;
}
