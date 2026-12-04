/// Typed view of the backend's /meta schema. Everything the generic screens draw comes from here.
class Label {
  final String en, ar;
  const Label(this.en, this.ar);
  factory Label.from(dynamic j) => Label(j?['en'] ?? '', j?['ar'] ?? j?['en'] ?? '');
  String of(bool isAr) => isAr ? ar : en;
}

class EnumOpt {
  final String value;
  final Label label;
  EnumOpt(this.value, this.label);
}

class RefDef {
  final String path, label;
  final Map<String, String> filter;
  RefDef(this.path, this.label, this.filter);
}

class FieldMeta {
  final String name, type;
  final Label label;
  final bool required, readOnly, list;
  final List<EnumOpt> options;
  final RefDef? ref;
  /// Seeds a new form so dropdowns and required fields start filled (the server applies the same default).
  final dynamic defaultValue;
  FieldMeta(this.name, this.type, this.label, this.required, this.readOnly, this.list, this.options, this.ref, [this.defaultValue]);
  factory FieldMeta.from(Map<String, dynamic> j) => FieldMeta(
        j['name'], j['type'], Label.from(j['label']), j['required'] == true, j['readOnly'] == true, j['list'] == true,
        ((j['options'] ?? []) as List).map((o) => EnumOpt(o['value'], Label.from(o))).toList(),
        j['ref'] == null
            ? null
            : RefDef(j['ref']['path'], j['ref']['label'],
                Map<String, String>.from((j['ref']['filter'] ?? {}) as Map)),
        j['default'],
      );
}

class ActionMeta {
  final String key, path;
  final Label label;
  final String? whenField;
  final List<String> whenIn;
  final String style;
  final bool confirm;
  /// When set, the client asks for one value (e.g. a payment amount) and sends it as `promptField` in the body.
  final String? promptField;
  final Label? promptLabel;
  ActionMeta(this.key, this.path, this.label, this.whenField, this.whenIn, this.style, this.confirm, [this.promptField, this.promptLabel]);
  factory ActionMeta.from(Map<String, dynamic> j) => ActionMeta(
        j['key'], j['path'], Label.from(j['label']), j['when']?['field'],
        ((j['when']?['in'] ?? []) as List).cast<String>(), j['style'] ?? 'default', j['confirm'] == true,
        j['prompt']?['field'], j['prompt'] == null ? null : Label.from(j['prompt']['label']));
  bool visibleFor(Map<String, dynamic> rec) => whenField == null || whenIn.contains(rec[whenField]);
}

class ResourceMeta {
  final String name, path;
  final Label label;
  final List<FieldMeta> fields;
  final List<FieldMeta> lineFields;
  final List<ActionMeta> actions;
  final bool noCreate, noDelete, canImport;
  ResourceMeta(this.name, this.path, this.label, this.fields, this.lineFields, this.actions, this.noCreate, this.noDelete, [this.canImport = false]);
  bool get hasLines => lineFields.isNotEmpty;
  factory ResourceMeta.from(Map<String, dynamic> j) => ResourceMeta(
        j['name'], j['path'], Label.from(j['label']),
        (j['fields'] as List).map((f) => FieldMeta.from(f)).toList(),
        ((j['lineFields'] ?? []) as List).map((f) => FieldMeta.from(f)).toList(),
        ((j['actions'] ?? []) as List).map((a) => ActionMeta.from(a)).toList(),
        j['noCreate'] == true, j['noDelete'] == true, j['canImport'] == true);
}

class MenuItemMeta {
  final String key, path, icon;
  final Label label;
  MenuItemMeta(this.key, this.path, this.icon, this.label);
}

class ModuleMeta {
  final String name;
  final Label label;
  final List<MenuItemMeta> menu;
  final List<ResourceMeta> resources;
  ModuleMeta(this.name, this.label, this.menu, this.resources);
  factory ModuleMeta.from(Map<String, dynamic> j) => ModuleMeta(
        j['name'], Label.from(j['label']),
        (j['menu'] as List).map((m) => MenuItemMeta(m['key'], m['path'], m['icon'], Label.from(m['label']))).toList(),
        (j['resources'] as List).map((r) => ResourceMeta.from(r)).toList());
}

class Kpi {
  final String key, format, icon;
  final Label label;
  final num value;
  Kpi(this.key, this.format, this.icon, this.label, this.value);
  factory Kpi.from(Map<String, dynamic> j) => Kpi(j['key'], j['format'], j['icon'], Label.from(j['label']), j['value']);
}

class AppUser {
  final String name, email, role;
  AppUser(this.name, this.email, this.role);
}
