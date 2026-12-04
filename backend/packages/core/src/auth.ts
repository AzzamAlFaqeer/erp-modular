import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { Db } from './db.ts';

export interface AuthUser {
  id: number;
  email: string;
  name: string;
  role: string;
}

export function hashPassword(pw: string): string {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(pw, salt, 32).toString('hex')}`;
}
export function verifyPassword(pw: string, stored: string): boolean {
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const a = Buffer.from(hash, 'hex');
  const b = scryptSync(pw, salt, 32);
  return a.length === b.length && timingSafeEqual(a, b);
}

const b64 = (b: Buffer | string) => Buffer.from(b).toString('base64url');

export class Auth {
  db: Db;
  secret: string;
  constructor(db: Db) {
    this.db = db;
    let row = db.get(`SELECT value FROM core_settings WHERE key = 'jwt_secret'`);
    if (!row) {
      db.run(`INSERT INTO core_settings (key, value) VALUES ('jwt_secret', ?)`, randomBytes(32).toString('hex'));
      row = db.get(`SELECT value FROM core_settings WHERE key = 'jwt_secret'`);
    }
    this.secret = row!.value;
  }
  sign(u: AuthUser): string {
    const head = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
    const body = b64(JSON.stringify({ ...u, exp: Math.floor(Date.now() / 1000) + 60 * 60 * 12 }));
    const sig = b64(createHmac('sha256', this.secret).update(`${head}.${body}`).digest());
    return `${head}.${body}.${sig}`;
  }
  verify(token: string | null): AuthUser | null {
    if (!token) return null;
    const [h, b, s] = token.split('.');
    if (!h || !b || !s) return null;
    const expect = b64(createHmac('sha256', this.secret).update(`${h}.${b}`).digest());
    if (expect !== s) return null;
    const p = JSON.parse(Buffer.from(b, 'base64url').toString());
    if (p.exp < Date.now() / 1000) return null;
    return { id: p.id, email: p.email, name: p.name, role: p.role };
  }
  login(email: string, password: string): AuthUser | null {
    const u = this.db.get('SELECT * FROM core_users WHERE email = ? AND active = 1', String(email).toLowerCase());
    if (!u || !verifyPassword(String(password), u.password_hash)) return null;
    return { id: u.id, email: u.email, name: u.name, role: u.role };
  }
}
