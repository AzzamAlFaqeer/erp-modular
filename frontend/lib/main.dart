import 'package:app_core/app_core.dart';
import 'package:feature_accounting/feature_accounting.dart';
import 'package:feature_hr/feature_hr.dart';
import 'package:feature_inventory/feature_inventory.dart';
import 'package:feature_purchasing/feature_purchasing.dart';
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

/// CRM, Sales and Purchasing need no Flutter code: their screens are generated from the backend schema.
/// Features below only add what generic screens cannot do.
final features = [accountingFeature, hrFeature, inventoryFeature, purchasingFeature];

void main() => runApp(ProviderScope(overrides: [featuresProvider.overrideWithValue(features)], child: const ErpApp()));

class ErpApp extends ConsumerWidget {
  const ErpApp({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final locale = ref.watch(localeProvider);
    final user = ref.watch(authProvider).user;
    final arabic = locale.languageCode == 'ar';
    return MaterialApp(
      debugShowCheckedModeBanner: false,
      title: 'Modular ERP',
      locale: locale,
      supportedLocales: const [Locale('ar'), Locale('en')],
      localizationsDelegates: const [GlobalMaterialLocalizations.delegate, GlobalWidgetsLocalizations.delegate, GlobalCupertinoLocalizations.delegate],
      theme: buildTheme(Brightness.light, arabic: arabic),
      darkTheme: buildTheme(Brightness.dark, arabic: arabic),
      themeMode: ref.watch(themeModeProvider),
      home: user == null ? const LoginPage() : const Shell(),
    );
  }
}
