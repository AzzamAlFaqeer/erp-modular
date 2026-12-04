import { Db } from './db.ts';
import type { Driver } from './db.ts';
import type { Row } from './db.ts';
import { EventBus } from './events.ts';
import { Auth, hashPassword } from './auth.ts';
import type { AuthUser } from './auth.ts';
import { Router, createApp } from './http.ts';
import { ensureTables, registerCrud } from './crud.ts';
import { Audit, auditModule } from './audit.ts';
import { badRequest, forbidden, unauthorized } from './errors.ts';
import type { AppContext, ModuleManifest } from './types.ts';
import type { ServiceMap, ServiceName } from '@erp/contracts';

const CORE_SQL = `
CREATE TABLE IF NOT EXISTS core_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS core_migrations (module TEXT NOT NULL, idx INTEGER NOT NULL, PRIMARY KEY (module, idx));
CREATE TABLE IF NOT EXISTS core_sequences (prefix TEXT PRIMARY KEY, n INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS core_users (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
  password_hash TEXT NOT NULL, role TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1);
`;

export interface Erp {
  ctx: AppContext;
  router: Router;
  handle: ReturnType<typeof createApp>;
  modules: ModuleManifest[];
}

function sortByDeps(mods: ModuleManifest[]): ModuleManifest[] {
  const out: ModuleManifest[] = [];
  const seen = new Set<string>();
  const byName = new Map(mods.map((m) => [m.name, m]));
  const visit = (m: ModuleManifest, stack: string[]) => {
    if (seen.has(m.name)) return;
    if (stack.includes(m.name)) throw new Error(`Module dependency cycle: ${[...stack, m.name].join(' -> ')}`);
    for (const d of m.dependsOn) {
      const dep = byName.get(d);
      if (!dep) throw new Error(`Module "${m.name}" depends on missing module "${d}"`);
      visit(dep, [...stack, m.name]);
    }
    seen.add(m.name);
    out.push(m);
  };
  mods.forEach((m) => visit(m, []));
  return out;
}

export function buildErp(opts: { driver: Driver; modules: ModuleManifest[]; seed?: boolean }): Erp {
  const db = new Db(opts.driver);
  db.exec(CORE_SQL);
  const audit = new Audit(db);
  db.audit = audit;
  const bus = new EventBus(db);
  const auth = new Auth(db);
  const router = new Router();
  const svc = new Map<string, unknown>();
  const ctx: AppContext = {
    db,
    bus,
    services: {
      register: <K extends ServiceName>(name: K, api: ServiceMap[K]) => void svc.set(name, api),
      get: <K extends ServiceName>(name: K) => {
        const s = svc.get(name);
        if (!s) throw new Error(`Service "${name}" is not registered (missing module dependency?)`);
        return s as ServiceMap[K];
      },
    },
    nextNumber(prefix) {
      db.run(`INSERT INTO core_sequences (prefix, n) VALUES (?, 1) ON CONFLICT(prefix) DO UPDATE SET n = n + 1`, prefix);
      const n = db.get('SELECT n FROM core_sequences WHERE prefix = ?', prefix)!.n;
      return `${prefix}-${String(n).padStart(4, '0')}`;
    },
    today: () => db.get("SELECT value FROM core_settings WHERE key = 'clock'")?.value ?? new Date().toISOString().slice(0, 10),
  };

  const modules = sortByDeps([...opts.modules, auditModule]);
  const roleAccess = new Map(modules.map((m) => [m.name, m.roles]));

  for (const m of modules) {
    m.resources.forEach((r) => ensureTables(db, r));
    (m.migrations ?? []).forEach((sql, idx) => {
      if (!db.get('SELECT 1 x FROM core_migrations WHERE module = ? AND idx = ?', m.name, idx)) {
        try {
          db.exec(sql);
        } catch (e: any) {
          // ALTER TABLE ADD COLUMN on a database whose table was just created with the column: nothing to do.
          if (!/duplicate column/i.test(String(e?.message))) throw e;
        }
        db.run('INSERT INTO core_migrations (module, idx) VALUES (?, ?)', m.name, idx);
      }
    });
    m.services?.(ctx);
  }
  for (const m of modules) {
    m.resources.forEach((r) => registerCrud(ctx, router, m.name, r));
    m.routes?.(ctx, router);
    m.subscriptions?.(ctx);
  }

  // ---- core routes: auth, meta, dashboard, health ----
  router.add(null, 'GET', '/health', () => ({ ok: true, modules: modules.map((m) => m.name) }));
  router.add(null, 'POST', '/auth/login', (req) => {
    const u = auth.login(req.body.email, req.body.password);
    if (!u) throw unauthorized('Wrong email or password');
    return { token: auth.sign(u), user: u };
  });
  const allowed = (u: AuthUser) => modules.filter((m) => u.role === 'admin' || m.roles.includes(u.role));
  router.add(null, 'GET', '/auth/me', (req) => {
    if (!req.user) throw unauthorized();
    return { user: req.user };
  });
  router.add(null, 'GET', '/meta', (req) => {
    if (!req.user) throw unauthorized();
    return {
      modules: allowed(req.user).map((m) => ({
        name: m.name,
        label: m.label,
        menu: m.menu,
        resources: m.resources.map((r) => ({
          name: r.name,
          path: `/${m.name}/${r.name}`,
          label: r.label,
          fields: r.fields,
          lineFields: r.lines?.fields,
          actions: r.actions ?? [],
          noCreate: !!r.noCreate,
          noDelete: !!r.noDelete,
          canImport: !r.noCreate && !r.noImport && !r.lines,
        })),
      })),
    };
  });
  router.add(null, 'GET', '/dashboard', (req) => {
    if (!req.user) throw unauthorized();
    return { kpis: allowed(req.user).flatMap((m) => m.kpis?.(ctx) ?? []) };
  });
  router.add(null, 'POST', '/admin/events/retry', (req) => {
    if (req.user?.role !== 'admin') throw unauthorized('Admin only');
    db.run(`UPDATE core_events SET attempts = 0 WHERE status = 'pending'`);
    return { ok: true };
  });
  router.add(null, 'GET', '/admin/events', (req) => {
    if (req.user?.role !== 'admin') throw unauthorized('Admin only');
    return { items: db.all('SELECT id, type, status, attempts, last_error, created_at FROM core_events ORDER BY id DESC LIMIT 100') };
  });

  const seedAll = () => {
    audit.actor = 'seed';
    const users: Row[] = [
      { email: 'admin@demo.local', name: 'Demo Admin', role: 'admin' },
      { email: 'sales@demo.local', name: 'Demo Sales', role: 'sales' },
      { email: 'warehouse@demo.local', name: 'Demo Warehouse', role: 'warehouse' },
      { email: 'accountant@demo.local', name: 'Demo Accountant', role: 'accountant' },
      { email: 'hr@demo.local', name: 'Demo HR', role: 'hr' },
    ];
    for (const u of users)
      db.run('INSERT INTO core_users (email, name, password_hash, role) VALUES (?,?,?,?)', u.email, u.name, hashPassword('demo1234'), u.role);
    db.tx(() => modules.forEach((m) => m.seed?.(ctx)));
  };
  /** Admin tools for the shared demo: wipe every table and re-seed, and move the business date for simulations. */
  router.add(null, 'POST', '/admin/reset', (req) => {
    if (req.user?.role !== 'admin') throw forbidden('Admin only');
    const keep = new Set(['core_migrations']);
    for (const t of db.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"))
      if (!keep.has(t.name)) db.run(`DELETE FROM ${t.name}`);
    if (db.get("SELECT 1 x FROM sqlite_master WHERE name = 'sqlite_sequence'")) db.run('DELETE FROM sqlite_sequence');
    seedAll();
    return { ok: true, reset: true };
  });
  router.add(null, 'POST', '/admin/clock', (req) => {
    if (req.user?.role !== 'admin') throw forbidden('Admin only');
    const d = req.body.date;
    if (d === null || d === undefined || d === '') db.run("DELETE FROM core_settings WHERE key = 'clock'");
    else {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d)) || Number.isNaN(Date.parse(String(d)))) throw badRequest('date must be YYYY-MM-DD');
      db.run("INSERT INTO core_settings (key, value) VALUES ('clock', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", String(d));
    }
    return { ok: true, today: ctx.today() };
  });
  router.add(null, 'GET', '/admin/users', (req) => {
    if (req.user?.role !== 'admin') throw forbidden('Admin only');
    return { items: db.all('SELECT id, email, name, role, active FROM core_users ORDER BY id') };
  });
  if (opts.seed && !db.get('SELECT 1 x FROM core_users LIMIT 1')) {
    seedAll();
    bus.drain();
  }

  const handle = createApp(router, {
    authenticate: (t) => {
      const u = auth.verify(t);
      audit.actor = u?.email ?? 'system';
      return u;
    },
    canAccess: (u, mod) => u.role === 'admin' || (roleAccess.get(mod) ?? []).includes(u.role),
    runInTx: (fn) => db.tx(fn),
    afterCommit: () => bus.drain(),
  });
  void badRequest;
  return { ctx, router, handle, modules };
}
