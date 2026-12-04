import type { AuditSink, Db, Row } from './db.ts';
import { field } from './fields.ts';
import type { ModuleManifest } from './types.ts';

const SKIP_COLS = new Set(['id', 'created_at']);
const show = (v: unknown) => (v === null || v === undefined ? null : typeof v === 'object' ? JSON.stringify(v) : String(v));

/** Per-field change log. One row per changed field on update; one summary row on create and on delete. */
export class Audit implements AuditSink {
  actor = 'system';
  private db: Db;
  constructor(db: Db) {
    this.db = db;
  }
  log(table: string, id: number, action: 'create' | 'update' | 'delete', before: Row | null, after: Row | null) {
    if (table.startsWith('core_')) return;
    const put = (field: string, o: unknown, n: unknown) =>
      this.db.run('INSERT INTO core_audit (at, user_email, action, tbl, record_id, field, old_value, new_value) VALUES (?,?,?,?,?,?,?,?)',
        new Date().toISOString().replace('T', ' ').slice(0, 19), this.actor, action, table, id, field, show(o), show(n));
    const strip = (r: Row) => Object.fromEntries(Object.entries(r).filter(([k, v]) => !SKIP_COLS.has(k) && v !== null && v !== undefined && k !== 'lines'));
    if (action === 'create') return put('*', null, strip(after!));
    if (action === 'delete') return put('*', strip(before!), null);
    for (const k of Object.keys(after!)) {
      if (SKIP_COLS.has(k)) continue;
      const a = show(before?.[k]), b = show(after![k]);
      if (a !== b) put(k, before?.[k], after![k]);
    }
  }
}

/** The audit log is itself a module so it gets list screens, search and CSV copy from the generic UI. Admin only (no roles). */
export const auditModule: ModuleManifest = {
  name: 'admin',
  label: { en: 'Administration', ar: 'الإدارة' },
  dependsOn: [],
  roles: [],
  menu: [{ key: 'admin-audit', path: '/admin/audit', icon: 'book', label: { en: 'Audit log', ar: 'سجل التغييرات' } }],
  resources: [{
    name: 'audit', table: 'core_audit', label: { en: 'Audit entry', ar: 'سجل تغيير' }, noCreate: true, noDelete: true,
    searchable: ['tbl', 'field', 'user_email', 'old_value', 'new_value', 'action'],
    fields: [
      field('at', 'string', 'When (UTC)', 'الوقت', { list: true }),
      field('user_email', 'string', 'User', 'المستخدم', { list: true }),
      field('action', 'string', 'Action', 'الإجراء', { list: true }),
      field('tbl', 'string', 'Table', 'الجدول', { list: true }),
      field('record_id', 'int', 'Record', 'السجل', { list: true }),
      field('field', 'string', 'Field', 'الحقل', { list: true }),
      field('old_value', 'text', 'Old value', 'القيمة السابقة', { list: true }),
      field('new_value', 'text', 'New value', 'القيمة الجديدة', { list: true }),
    ],
    hooks: { lockedReason: () => 'The audit log is append-only' },
  }],
};
