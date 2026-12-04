import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter/material.dart';
import 'api.dart';
import 'models.dart';

const apiUrlDefine = String.fromEnvironment('API_URL', defaultValue: 'http://localhost:3000');

final apiProvider = Provider<ApiClient>((ref) => ApiClient(apiUrlDefine));

class AuthState {
  final AppUser? user;
  const AuthState(this.user);
}

class AuthNotifier extends StateNotifier<AuthState> {
  final ApiClient api;
  AuthNotifier(this.api) : super(const AuthState(null)) {
    api.onUnauthorized = logout;
  }
  Future<void> login(String email, String password) async {
    final r = await api.post('/auth/login', {'email': email, 'password': password});
    api.token = r['token'];
    final u = r['user'];
    state = AuthState(AppUser(u['name'], u['email'], u['role']));
  }

  void logout() {
    api.token = null;
    state = const AuthState(null);
  }
}

final authProvider = StateNotifierProvider<AuthNotifier, AuthState>((ref) => AuthNotifier(ref.read(apiProvider)));

/// Schema of all modules the current user may use. Re-fetched after login.
final metaProvider = FutureProvider<List<ModuleMeta>>((ref) async {
  ref.watch(authProvider);
  if (ref.read(authProvider).user == null) return [];
  final r = await ref.read(apiProvider).get('/meta');
  return (r['modules'] as List).map((m) => ModuleMeta.from(m)).toList();
});

ResourceMeta? findResource(List<ModuleMeta> mods, String path) {
  for (final m in mods) {
    for (final r in m.resources) {
      if (r.path == path) return r;
    }
  }
  return null;
}

final kpisProvider = FutureProvider.autoDispose<List<Kpi>>((ref) async {
  final r = await ref.read(apiProvider).get('/dashboard');
  return (r['kpis'] as List).map((k) => Kpi.from(k)).toList();
});

/// Bumped after any write so lists and dashboards refresh.
final refreshProvider = StateProvider<int>((ref) => 0);

class RefKey {
  final String path;
  final Map<String, String> filter;
  RefKey(this.path, this.filter);
  @override
  bool operator ==(Object o) => o is RefKey && o.path == path && o.filter.toString() == filter.toString();
  @override
  int get hashCode => Object.hash(path, filter.toString());
}

/// id -> row for a referenced resource; used for dropdowns and to show names instead of ids.
final refRowsProvider = FutureProvider.family<List<Map<String, dynamic>>, RefKey>((ref, key) async {
  ref.watch(refreshProvider);
  final r = await ref.read(apiProvider).get(key.path, {'limit': '500', ...key.filter});
  return (r['items'] as List).cast<Map<String, dynamic>>();
});

final localeProvider = StateProvider<Locale>((ref) => const Locale('ar'));
final themeModeProvider = StateProvider<ThemeMode>((ref) => ThemeMode.light);

/// Simple stack navigation shared by the shell and all pages.
class NavEntry {
  final String kind; // list | detail | form | custom
  final String path; // resource path or custom page key
  final int? id;
  NavEntry(this.kind, this.path, [this.id]);
}

class NavNotifier extends StateNotifier<List<NavEntry>> {
  NavNotifier() : super([NavEntry('home', '/')]);
  void reset(NavEntry e) => state = [e];
  void push(NavEntry e) => state = [...state, e];
  void pop() {
    if (state.length > 1) state = state.sublist(0, state.length - 1);
  }
}

final navProvider = StateNotifierProvider<NavNotifier, List<NavEntry>>((ref) => NavNotifier());
