import { DatabaseSync } from 'node:sqlite';
import type { Driver, Row } from './db.ts';

export class NodeDriver implements Driver {
  raw: DatabaseSync;
  savepoints = true;
  constructor(file: string) {
    this.raw = new DatabaseSync(file);
    this.raw.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  }
  all(sql: string, params: any[]): Row[] {
    return this.raw.prepare(sql).all(...params) as Row[];
  }
  run(sql: string, params: any[]) {
    const r = this.raw.prepare(sql).run(...params);
    return { changes: Number(r.changes), id: Number(r.lastInsertRowid) };
  }
  exec(sql: string) {
    this.raw.exec(sql);
  }
  transaction<T>(fn: () => T): T {
    this.raw.exec('BEGIN');
    try {
      const out = fn();
      this.raw.exec('COMMIT');
      return out;
    } catch (e) {
      this.raw.exec('ROLLBACK');
      throw e;
    }
  }
  savepoint(name: string, action: 'begin' | 'release' | 'rollback') {
    if (action === 'begin') this.raw.exec(`SAVEPOINT ${name}`);
    else if (action === 'release') this.raw.exec(`RELEASE ${name}`);
    else this.raw.exec(`ROLLBACK TO ${name}; RELEASE ${name}`);
  }
}
