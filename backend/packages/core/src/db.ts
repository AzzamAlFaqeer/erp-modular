export type Row = Record<string, any>;

/** Storage driver. Node uses node:sqlite, the Cloudflare build uses Durable Object SQLite. */
export interface Driver {
  all(sql: string, params: any[]): Row[];
  run(sql: string, params: any[]): { changes: number; id: number };
  exec(sql: string): void;
  /** Run fn atomically (outermost transaction). */
  transaction<T>(fn: () => T): T;
  /** True if nested rollbacks are supported (savepoints). */
  savepoints: boolean;
  savepoint?(name: string, action: 'begin' | 'release' | 'rollback'): void;
}

export interface AuditSink {
  actor: string;
  log(table: string, id: number, action: 'create' | 'update' | 'delete', before: Row | null, after: Row | null): void;
}

export class Db {
  driver: Driver;
  /** Set by the core registry: every write through crud/patchRecord is logged per field. */
  audit?: AuditSink;
  depth = 0;
  constructor(driver: Driver) {
    this.driver = driver;
  }
  exec(sql: string) {
    this.driver.exec(sql);
  }
  all(sql: string, ...params: any[]): Row[] {
    return this.driver.all(sql, params);
  }
  get(sql: string, ...params: any[]): Row | undefined {
    return this.driver.all(sql, params)[0];
  }
  run(sql: string, ...params: any[]): { changes: number; id: number } {
    return this.driver.run(sql, params);
  }
  /** Nested-safe transaction: outermost is atomic, inner ones use savepoints when the driver has them. */
  tx<T>(fn: () => T): T {
    if (this.depth === 0) {
      return this.driver.transaction(() => {
        this.depth++;
        try {
          return fn();
        } finally {
          this.depth--;
        }
      });
    }
    if (!this.driver.savepoints) return fn();
    const name = `sp${this.depth}`;
    this.driver.savepoint!(name, 'begin');
    this.depth++;
    try {
      const out = fn();
      this.depth--;
      this.driver.savepoint!(name, 'release');
      return out;
    } catch (e) {
      this.depth--;
      this.driver.savepoint!(name, 'rollback');
      throw e;
    }
  }
}
