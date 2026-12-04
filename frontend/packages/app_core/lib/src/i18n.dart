import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

bool isAr(BuildContext c) => Localizations.localeOf(c).languageCode == 'ar';

/// Inline bilingual text for UI chrome. Data labels come from the backend schema as {en, ar}.
String tr(BuildContext c, String en, String ar) => isAr(c) ? ar : en;

String money(num v, BuildContext c) {
  final f = NumberFormat('#,##0.00', 'en');
  return '${f.format(v)} ${tr(c, 'SAR', 'ر.س')}';
}

String intFmt(num v) => NumberFormat('#,##0.##', 'en').format(v);
