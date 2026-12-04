import type { Db } from './db.ts';
import type { EventMap, EventName } from '@erp/contracts';

type Handler = { name: string; fn: (payload: any, eventId: number) => void };

/**
 * Event bus with a transactional outbox. publish() only writes a row inside the caller's
 * transaction; drain() delivers after commit. Each (event, handler) delivery is recorded,
 * so a failed handler is retried on the next drain without re-running the ones that worked.
 */
export class EventBus {
  db: Db;
  handlers = new Map<string, Handler[]>();
  constructor(db: Db) {
    this.db = db;
    db.exec(`
      CREATE TABLE IF NOT EXISTS core_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, payload TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
      CREATE TABLE IF NOT EXISTS core_event_deliveries (
        event_id INTEGER NOT NULL, handler TEXT NOT NULL, PRIMARY KEY (event_id, handler));
    `);
  }
  subscribe<K extends EventName>(type: K, handler: string, fn: (p: EventMap[K], eventId: number) => void) {
    const list = this.handlers.get(type) ?? [];
    list.push({ name: handler, fn });
    this.handlers.set(type, list);
  }
  publish<K extends EventName>(type: K, payload: EventMap[K]) {
    this.db.run('INSERT INTO core_events (type, payload) VALUES (?, ?)', type, JSON.stringify(payload));
  }
  drain(maxRounds = 20) {
    for (let round = 0; round < maxRounds; round++) {
      const pending = this.db.all(`SELECT * FROM core_events WHERE status = 'pending' AND attempts < 5 ORDER BY id`);
      if (pending.length === 0) return;
      for (const ev of pending) this.deliver(ev);
    }
  }
  private deliver(ev: any) {
    const handlers = this.handlers.get(ev.type) ?? [];
    let failed: string | null = null;
    for (const h of handlers) {
      if (this.db.get('SELECT 1 x FROM core_event_deliveries WHERE event_id=? AND handler=?', ev.id, h.name)) continue;
      try {
        this.db.tx(() => {
          h.fn(JSON.parse(ev.payload), ev.id);
          this.db.run('INSERT INTO core_event_deliveries (event_id, handler) VALUES (?, ?)', ev.id, h.name);
        });
      } catch (e: any) {
        failed = `${h.name}: ${e?.message ?? e}`;
      }
    }
    if (failed) this.db.run(`UPDATE core_events SET attempts = attempts + 1, last_error = ? WHERE id = ?`, failed, ev.id);
    else this.db.run(`UPDATE core_events SET status = 'done' WHERE id = ?`, ev.id);
  }
}
