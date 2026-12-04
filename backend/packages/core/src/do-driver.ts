import type { Driver, Row } from './db.ts';

/** Minimal shape of Cloudflare's Durable Object SQLite storage (kept structural so core has no CF dependency). */
export interface DoStorage {
  sql: { exec(q: string, ...b: any[]): { toArray(): any[] } };
  transactionSync<T>(fn: () => T): T;
}

export class DoDriver implements Driver {
  s: DoStorage;
  savepoints = false;
  constructor(storage: DoStorage) {
    this.s = storage;
  }
  all(sql: string, params: any[]): Row[] {
    return this.s.sql.exec(sql, ...params).toArray();
  }
  run(sql: string, params: any[]) {
    this.s.sql.exec(sql, ...params).toArray();
    const r = this.s.sql.exec('SELECT last_insert_rowid() id, changes() c').toArray()[0];
    return { changes: Number(r.c), id: Number(r.id) };
  }
  exec(sql: string) {
    for (const stmt of sql.split(';')) {
      const q = stmt.trim();
      if (q && !/^PRAGMA/i.test(q)) this.s.sql.exec(q).toArray();
    }
  }
  transaction<T>(fn: () => T): T {
    return this.s.transactionSync(fn);
  }
}
