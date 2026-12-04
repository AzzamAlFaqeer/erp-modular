import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

const brand = Color(0xFF0F766E);

ThemeData buildTheme(Brightness b, {required bool arabic}) {
  final scheme = ColorScheme.fromSeed(seedColor: brand, brightness: b);
  final base = ThemeData(useMaterial3: true, colorScheme: scheme, brightness: b);
  final text = arabic ? GoogleFonts.cairoTextTheme(base.textTheme) : GoogleFonts.interTextTheme(base.textTheme);
  return base.copyWith(
    textTheme: text,
    scaffoldBackgroundColor: b == Brightness.light ? const Color(0xFFF4F6F8) : null,
    cardTheme: CardThemeData(
      elevation: 0,
      color: b == Brightness.light ? Colors.white : null,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14), side: BorderSide(color: scheme.outlineVariant)),
    ),
    inputDecorationTheme: InputDecorationTheme(border: OutlineInputBorder(borderRadius: BorderRadius.circular(10)), isDense: true),
    appBarTheme: const AppBarTheme(centerTitle: false, scrolledUnderElevation: 0),
  );
}
