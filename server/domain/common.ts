import type { Db } from '../db';

export class DomainError extends Error {
  constructor(public readonly code: string, message: string, public readonly status = 400) {
    super(message); this.name = 'DomainError';
  }
}
export function inTransaction<T>(db: Db, fn: () => T): T { return db.raw.isTransaction ? fn() : db.tx(fn); }
export function nowIso(now: Date): string { return now.toISOString(); }
export function nextCode(db: Db, prefix: 'RSV' | 'ERR', date: string): string {
  const like = `${prefix}-${date.replaceAll('-', '')}-%`;
  const count = db.get<{ n: number }>('SELECT COUNT(*) AS n FROM reservations WHERE code LIKE ?', like)?.n ?? 0;
  if (prefix === 'ERR') return `${prefix}-${date.replaceAll('-', '')}-${String((db.get<{ n: number }>('SELECT COUNT(*) AS n FROM errands WHERE code LIKE ?', like)?.n ?? 0) + 1).padStart(4, '0')}`;
  return `${prefix}-${date.replaceAll('-', '')}-${String(count + 1).padStart(4, '0')}`;
}
export function parseId(value: string, prefix: string): string {
  if (!value.startsWith(`${prefix}-`)) throw new DomainError('not_found', '记录不存在', 404);
  return value;
}
