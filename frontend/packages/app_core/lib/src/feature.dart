import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'models.dart';

typedef ListToolbarBuilder = Widget Function(BuildContext context, WidgetRef ref, ResourceMeta resource);

/// What a feature package contributes to the shell. Features never import each other;
/// the shell (and the backend schema) is the only place modules meet.
class FeatureModule {
  final String module;

  /// Custom pages keyed by their menu path, e.g. '/accounting/reports'.
  final Map<String, WidgetBuilder> pages;

  /// Extra buttons on a resource list toolbar, keyed by resource path.
  final Map<String, ListToolbarBuilder> listToolbar;
  const FeatureModule(this.module, {this.pages = const {}, this.listToolbar = const {}});
}

final featuresProvider = Provider<List<FeatureModule>>((ref) => const []);
