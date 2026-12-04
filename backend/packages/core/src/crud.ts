import type { Db, Row } from './db.ts';
import type { FieldDef } from '@erp/contracts';
import { HttpError, badRequest, notFound, conflict, forbidden } from './errors.ts';
import type { AppContext, ResourceDef } from './types.ts';
import type { Router } from './http.ts';
import { parseCsv } from './csv.ts';

const sqlType = (f: FieldDef) =>
  ['int', 'ref', 'bool'].includes(f.type) ? 'INTEGER' : ['number', 'money'].includes(f.type) ? 'REAL' : 'TEXT';

const cols = (fields: FieldDef[]) => fields.map((f) => `${f.name} ${sqlType(f)}`).join(', ');

/** Tables for plain resources are generated from their field definitions: one source of truth. */
export function ensureTables(db: Db, r: ResourceDef) {
  db.exec(
    `CREATE TABLE IF NOT EXISTS ${r.table} (id INTEGER PRIMARY KEY AUTOINCREMENT, ${cols(r.fields)}, created_at TEXT NOT NULL DEFAULT (datetime('now')))`,
  );
  if (r.numbering) db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS ux_${r.table}_${r.numbering.field} ON ${r.table}(${r.numbering.field})`);
  if (r.lines) {
    db.exec(
      `CREATE TABLE IF NOT EXISTS ${r.lines.table} (id INTEGER PRIMARY KEY AUTOINCREMENT, ${r.lines.fk} INTEGER NOT NULL, ${cols(r.lines.fields)})`,
    );
    db.exec(`CREATE INDEX IF NOT EXISTS ix_${r.lines.table}_fk ON ${r.lines.table}(${r.lines.fk})`);
  }
}

function coerce(f: FieldDef, v: any): any {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  switch (f.type) {
    case 'int':
    case 'ref':
    case 'number':
    case 'money': {
      const n = Number(v);
      if (!Number.isFinite(n)) throw badRequest(`${f.name} must be a number`);
      return f.type === 'money' ? Math.round(n * 100) / 100 : n;
    }
    case 'bool':
      return v === true || v === 1 || v === '1' || v === 'true' ? 1 : 0;
    case 'enum':
      if (!f.options?.some((o) => o.value === v)) throw badRequest(`${f.name} has an invalid value`);
      return String(v);
    default:
      return String(v);
  }
}

/** Keep only writable fields from client input, coerced; apply defaults on create. */
export function normalize(fields: FieldDef[], input: Row, creating: boolean): Row {
  const out: Row = {};
  for (const f of fields) {
    if (f.readOnly) {
      if (creating && f.default !== undefined) out[f.name] = f.default;
      continue;
    }
    let v = coerce(f, input[f.name]);
    if (v === undefined && creating) v = f.default ?? null;
    if (v !== undefined) out[f.name] = v;
  }
  return out;
}

function requireFields(fields: FieldDef[], rec: Row, what: string) {
  for (const f of fields) {
    if (f.required && !f.readOnly && (rec[f.name] === null || rec[f.name] === undefined))
      throw badRequest(`${what}: ${f.label.en} is required`);
  }
}

export function getRecord(db: Db, r: ResourceDef, id: number | string): Row {
  const rec = db.get(`SELECT * FROM ${r.table} WHERE id = ?`, id);
  if (!rec) throw notFound(`${r.label.en} not found`);
  if (r.lines) rec.lines = db.all(`SELECT * FROM ${r.lines.table} WHERE ${r.lines.fk} = ? ORDER BY id`, id);
  return rec;
}

export function patchRecord(db: Db, table: string, id: number, patch: Row) {
  const keys = Object.keys(patch);
  if (keys.length === 0) return;
  const before = db.audit ? db.get(`SELECT * FROM ${table} WHERE id = ?`, id) ?? null : null;
  db.run(`UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, ...keys.map((k) => patch[k]), id);
  if (db.audit && before) db.audit.log(table, id, 'update', before, { ...before, ...patch });
}

function insertRow(db: Db, table: string, rec: Row): number {
  const keys = Object.keys(rec);
  const id = db.run(
    `INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`,
    ...keys.map((k) => rec[k]),
  ).id;
  db.audit?.log(table, id, 'create', null, rec);
  return id;
}

function writeLines(ctx: AppContext, r: ResourceDef, id: number, lines: Row[]) {
  const L = r.lines!;
  ctx.db.run(`DELETE FROM ${L.table} WHERE ${L.fk} = ?`, id);
  for (const raw of lines) {
    const line = normalize(L.fields, raw, true);
    requireFields(L.fields, line, 'Line');
    insertRow(ctx.db, L.table, { ...line, [L.fk]: id });
  }
}

export function registerCrud(ctx: AppContext, router: Router, module: string, r: ResourceDef) {
  const scoped = router.scoped(module);
  // Optional per-resource write roles (admin always allowed): reads stay open to the module's roles.
  const guard = (h: (req: any) => unknown) => (req: any) => {
    if (r.writeRoles && req.user?.role !== 'admin' && !r.writeRoles.includes(req.user?.role)) throw forbidden(`Only ${['admin', ...r.writeRoles].join(', ')} can change ${r.label.en}`);
    return h(req);
  };
  const api = { get: scoped.get, post: (p: string, h: any) => scoped.post(p, guard(h)), put: (p: string, h: any) => scoped.put(p, guard(h)), del: (p: string, h: any) => scoped.del(p, guard(h)) };
  const base = `/${r.name}`;
  const db = ctx.db;
  const fieldNames = new Set(['id', ...r.fields.map((f) => f.name)]);

  api.get(base, (req) => {
    const where: string[] = [];
    const params: any[] = [];
    for (const [k, v] of Object.entries(req.query)) {
      if (fieldNames.has(k)) {
        where.push(`${k} = ?`);
        params.push(v);
      }
    }
    if (req.query.q && r.searchable?.length) {
      where.push('(' + r.searchable.map((c) => `${c} LIKE ?`).join(' OR ') + ')');
      for (const _ of r.searchable) params.push(`%${req.query.q}%`);
    }
    const sortCol = fieldNames.has(req.query.sort ?? '') ? req.query.sort : (r.sort ?? 'id');
    const dir = (req.query.dir ?? (r.sort ? 'asc' : 'desc')).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
    const limit = Math.min(Number(req.query.limit ?? 50) || 50, 500);
    const offset = Number(req.query.offset ?? 0) || 0;
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = db.get(`SELECT COUNT(*) c FROM ${r.table} ${w}`, ...params)!.c;
    const items = db.all(`SELECT * FROM ${r.table} ${w} ORDER BY ${sortCol} ${dir} LIMIT ? OFFSET ?`, ...params, limit, offset);
    return { items, total };
  });

  api.get(`${base}/:id`, (req) => getRecord(db, r, req.params.id!));

  if (!r.noCreate && !r.noImport && !r.lines) {
    /** All-or-nothing CSV import: the header row holds field names, every row passes the same checks as the create form.
     *  The request runs in one transaction, so the first bad row aborts and nothing is saved. */
    api.post(`${base}/import`, (req) => {
      const table = parseCsv(String(req.body.csv ?? ''));
      if (table.length < 2) throw badRequest('CSV needs a header row and at least one data row');
      const header = table[0]!.map((h) => h.trim());
      const byName = new Map(r.fields.map((f) => [f.name, f]));
      const system = new Set(['id', 'created_at']);
      const unknown = header.filter((h) => !byName.has(h) && !system.has(h));
      if (unknown.length) throw badRequest(`Unknown column: ${unknown.join(', ')}`);
      let created = 0;
      table.slice(1).forEach((cells, i) => {
        try {
          const input: Row = {};
          header.forEach((h, c) => { if (byName.has(h)) input[h] = cells[c] ?? ''; });
          const rec = normalize(r.fields, input, true);
          requireFields(r.fields, rec, r.label.en);
          r.hooks?.validate?.(rec, undefined, ctx);
          r.hooks?.beforeSave?.(rec, undefined, ctx);
          if (r.numbering) rec[r.numbering.field] = ctx.nextNumber(r.numbering.prefix);
          const saved = getRecord(db, r, insertRow(db, r.table, rec));
          r.hooks?.afterCreate?.(saved, ctx);
          created++;
        } catch (e: any) {
          if (e instanceof HttpError) throw new HttpError(e.status, `Row ${i + 2}: ${e.message}`);
          throw e;
        }
      });
      return { ok: true, created };
    });
  }

  if (!r.noCreate) {
    api.post(base, (req) => {
      const rec = normalize(r.fields, req.body, true);
      const lines = r.lines ? (Array.isArray(req.body.lines) ? req.body.lines : []) : undefined;
      requireFields(r.fields, rec, r.label.en);
      r.hooks?.validate?.(rec, lines, ctx);
      r.hooks?.beforeSave?.(rec, lines, ctx);
      if (r.numbering) rec[r.numbering.field] = ctx.nextNumber(r.numbering.prefix);
      const id = insertRow(db, r.table, rec);
      if (r.lines && lines) writeLines(ctx, r, id, lines);
      const saved = getRecord(db, r, id);
      r.hooks?.afterCreate?.(saved, ctx);
      return saved;
    });
  }

  api.put(`${base}/:id`, (req) => {
    const existing = getRecord(db, r, req.params.id!);
    const locked = r.hooks?.lockedReason?.(existing);
    if (locked) throw conflict(locked);
    const input = normalize(r.fields, req.body, false);
    const rec = { ...existing, ...input };
    delete rec.lines;
    const lines = r.lines && Array.isArray(req.body.lines) ? req.body.lines : undefined;
    requireFields(r.fields, rec, r.label.en);
    r.hooks?.validate?.(rec, lines ?? existing.lines, ctx, existing);
    r.hooks?.beforeSave?.(rec, lines ?? existing.lines, ctx, existing);
    const patch: Row = {};
    for (const f of r.fields) patch[f.name] = rec[f.name];
    patchRecord(db, r.table, existing.id, patch);
    if (r.lines && lines) {
      writeLines(ctx, r, existing.id, lines);
      const lineKey = (ls: Row[]) => ls.map((l) => `${l.product_id ?? l.name}x${l.qty}@${l.unit_price ?? ''}`).join('; ');
      const now = getRecord(db, r, existing.id).lines;
      if (lineKey(existing.lines ?? []) !== lineKey(now)) db.audit?.log(r.table, existing.id, 'update', { lines: lineKey(existing.lines ?? []) }, { lines: lineKey(now) });
    }
    return getRecord(db, r, existing.id);
  });

  if (!r.noDelete) {
    api.del(`${base}/:id`, (req) => {
      const existing = getRecord(db, r, req.params.id!);
      const locked = r.hooks?.lockedReason?.(existing);
      if (locked) throw conflict(locked);
      if (r.lines) db.run(`DELETE FROM ${r.lines.table} WHERE ${r.lines.fk} = ?`, existing.id);
      db.run(`DELETE FROM ${r.table} WHERE id = ?`, existing.id);
      db.audit?.log(r.table, existing.id, 'delete', existing, null);
      return { ok: true };
    });
  }
}
