import 'package:app_core/app_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

/// Accounting contributes the financial reports page; invoices, journal and accounts are generic screens.
final accountingFeature = FeatureModule('accounting', pages: {
  '/accounting/reports': (context) => const ReportsPage(),
});

final _report = FutureProvider.autoDispose.family<Map<String, dynamic>, String>((ref, name) async {
  ref.watch(refreshProvider);
  return Map<String, dynamic>.from(await ref.read(apiProvider).get('/accounting/reports/$name'));
});

class ReportsPage extends StatelessWidget {
  const ReportsPage({super.key});
  @override
  Widget build(BuildContext context) {
    return DefaultTabController(
      length: 3,
      child: PageFrame(
        scroll: false,
        title: tr(context, 'Financial reports', 'التقارير المالية'),
        child: Expanded(
          child: Column(children: [
            TabBar(isScrollable: true, tabAlignment: TabAlignment.start, tabs: [
              Tab(text: tr(context, 'Trial balance', 'ميزان المراجعة')),
              Tab(text: tr(context, 'Profit and loss', 'الأرباح والخسائر')),
              Tab(text: tr(context, 'Balance sheet', 'الميزانية')),
            ]),
            const SizedBox(height: 12),
            const Expanded(child: TabBarView(children: [_TrialBalance(), _Pnl(), _BalanceSheet()])),
          ]),
        ),
      ),
    );
  }
}

Widget _table(BuildContext context, List rows, ) => DataTable(
      columns: [
        DataColumn(label: Text(tr(context, 'Code', 'الرمز'))),
        DataColumn(label: Text(tr(context, 'Account', 'الحساب'))),
        DataColumn(label: Text(tr(context, 'Debit', 'مدين')), numeric: true),
        DataColumn(label: Text(tr(context, 'Credit', 'دائن')), numeric: true),
        DataColumn(label: Text(tr(context, 'Balance', 'الرصيد')), numeric: true),
      ],
      rows: [
        for (final r in rows)
          DataRow(cells: [
            DataCell(Text('${r['code']}')),
            DataCell(Text('${r['name']}')),
            DataCell(Text(money(r['debit'], context))),
            DataCell(Text(money(r['credit'], context))),
            DataCell(Text(money(r['balance'], context), style: const TextStyle(fontWeight: FontWeight.w700))),
          ]),
      ],
    );

class _Section extends StatelessWidget {
  final String title;
  final List rows;
  final num total;
  const _Section(this.title, this.rows, this.total);
  @override
  Widget build(BuildContext context) => Card(
        clipBehavior: Clip.antiAlias,
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Padding(padding: const EdgeInsets.fromLTRB(16, 14, 16, 0), child: Text(title, style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700))),
          SingleChildScrollView(scrollDirection: Axis.horizontal, child: _table(context, rows)),
          Padding(padding: const EdgeInsets.all(16), child: Text('${tr(context, 'Total', 'الإجمالي')}: ${money(total, context)}', style: const TextStyle(fontWeight: FontWeight.w800))),
        ]),
      );
}

class _Async extends ConsumerWidget {
  final String name;
  final Widget Function(BuildContext, Map<String, dynamic>) builder;
  const _Async(this.name, this.builder);
  @override
  Widget build(BuildContext context, WidgetRef ref) => ref.watch(_report(name)).when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (e, _) => ErrorView(e),
        data: (d) => SingleChildScrollView(child: builder(context, d)),
      );
}

class _TrialBalance extends StatelessWidget {
  const _TrialBalance();
  @override
  Widget build(BuildContext context) => _Async('trial-balance', (c, d) => Card(
        clipBehavior: Clip.antiAlias,
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          SingleChildScrollView(scrollDirection: Axis.horizontal, child: _table(c, d['rows'])),
          Padding(
            padding: const EdgeInsets.all(16),
            child: Row(children: [
              Icon(d['totalDebit'] == d['totalCredit'] ? Icons.check_circle : Icons.error, color: d['totalDebit'] == d['totalCredit'] ? Colors.green : Colors.red, size: 20),
              const SizedBox(width: 8),
              Text('${tr(c, 'Debit', 'مدين')} ${money(d['totalDebit'], c)}  |  ${tr(c, 'Credit', 'دائن')} ${money(d['totalCredit'], c)}', style: const TextStyle(fontWeight: FontWeight.w700)),
            ]),
          ),
        ]),
      ));
}

class _Pnl extends StatelessWidget {
  const _Pnl();
  @override
  Widget build(BuildContext context) => _Async('pnl', (c, d) => Column(children: [
        _Section(tr(c, 'Revenue', 'الإيرادات'), d['revenue'], d['totalRevenue']),
        const SizedBox(height: 12),
        _Section(tr(c, 'Expenses', 'المصروفات'), d['expenses'], d['totalExpenses']),
        const SizedBox(height: 12),
        Card(child: ListTile(title: Text(tr(c, 'Net profit', 'صافي الربح')), trailing: Text(money(d['netProfit'], c), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)))),
      ]));
}

class _BalanceSheet extends StatelessWidget {
  const _BalanceSheet();
  @override
  Widget build(BuildContext context) => _Async('balance-sheet', (c, d) => Column(children: [
        _Section(tr(c, 'Assets', 'الأصول'), d['assets'], d['totalAssets']),
        const SizedBox(height: 12),
        _Section(tr(c, 'Liabilities', 'الخصوم'), d['liabilities'], d['totalLiabilities']),
        const SizedBox(height: 12),
        _Section(tr(c, 'Equity', 'حقوق الملكية'), d['equity'], d['totalEquity']),
        Padding(
          padding: const EdgeInsets.all(8),
          child: Text('${tr(c, 'Includes current profit', 'يشمل أرباح الفترة')}: ${money(d['currentProfit'], c)}', style: Theme.of(c).textTheme.bodySmall),
        ),
      ]));
}
