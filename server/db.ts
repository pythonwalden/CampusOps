// SQLite 访问层：打开、迁移、事务助手。所有 SQL 都从这里进，换 D1 时只改这一层。
import { DatabaseSync } from 'node:sqlite';
import type { SQLInputValue } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export type Row = Record<string, unknown>;

export interface RunResult {
  changes: number;
  lastInsertRowid: number;
}

/** SQLite 扩展错误码：1555 = 主键冲突，2067 = 唯一约束冲突 */
export function isUniqueViolation(e: unknown): boolean {
  const errcode = (e as { errcode?: number } | null)?.errcode;
  return errcode === 1555 || errcode === 2067;
}

export class Db {
  constructor(readonly raw: DatabaseSync) {}

  get<T extends Row>(sql: string, ...params: SQLInputValue[]): T | undefined {
    return this.raw.prepare(sql).get(...params) as T | undefined;
  }

  all<T extends Row>(sql: string, ...params: SQLInputValue[]): T[] {
    return this.raw.prepare(sql).all(...params) as T[];
  }

  run(sql: string, ...params: SQLInputValue[]): RunResult {
    const r = this.raw.prepare(sql).run(...params);
    return {
      changes: Number(r.changes),
      lastInsertRowid: Number(r.lastInsertRowid),
    };
  }

  exec(sql: string): void {
    this.raw.exec(sql);
  }

  /**
   * 立即写事务。fn 必须是同步的——中间不能有 await，这样在单进程里天然串行，
   * 任何一步抛错就整体回滚，不会留下半单。
   */
  tx<T>(fn: () => T): T {
    if (this.raw.isTransaction) {
      throw new Error('tx() 不能嵌套调用');
    }
    this.raw.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.raw.exec('COMMIT');
      return result;
    } catch (e) {
      try {
        this.raw.exec('ROLLBACK');
      } catch {
        // 连接已异常；原始错误更重要
      }
      throw e;
    }
  }

  close(): void {
    this.raw.close();
  }
}

const MIGRATIONS: string[] = [
  // v1
  `
  CREATE TABLE meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    display_name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'session',        -- session | seed
    created_at TEXT NOT NULL
  );

  CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    user_id TEXT NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    revoked_at TEXT
  );

  CREATE TABLE rooms (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    capacity INTEGER NOT NULL,
    amenities TEXT NOT NULL,                     -- JSON 数组
    open_min INTEGER NOT NULL,
    close_min INTEGER NOT NULL,
    location TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE reservations (
    id INTEGER PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    user_id TEXT NOT NULL REFERENCES users(id),
    room_id TEXT NOT NULL REFERENCES rooms(id),
    date TEXT NOT NULL,
    start_min INTEGER NOT NULL,
    end_min INTEGER NOT NULL,
    party_size INTEGER NOT NULL,
    purpose TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',       -- active | cancelled
    source TEXT NOT NULL DEFAULT 'agent',        -- agent | seed
    run_seq INTEGER,
    created_at TEXT NOT NULL,
    cancelled_at TEXT
  );
  CREATE INDEX idx_resv_room_date ON reservations(room_id, date, start_min);
  CREATE INDEX idx_resv_user ON reservations(user_id, id);

  -- 占用槽位：每个活跃预约占据它覆盖的每个 30 分钟槽。
  -- 复合主键是数据库级的“不可重叠”兜底，不依赖应用层先查后插。
  CREATE TABLE reservation_slots (
    room_id TEXT NOT NULL,
    date TEXT NOT NULL,
    start_min INTEGER NOT NULL,
    reservation_id INTEGER NOT NULL REFERENCES reservations(id),
    PRIMARY KEY (room_id, date, start_min)
  ) WITHOUT ROWID;

  CREATE TABLE errands (
    id INTEGER PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    user_id TEXT NOT NULL REFERENCES users(id),
    pickup TEXT NOT NULL,
    dropoff TEXT NOT NULL,
    item TEXT NOT NULL,
    reward_cents INTEGER NOT NULL,
    deadline TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'open',         -- open | cancelled
    run_seq INTEGER,
    created_at TEXT NOT NULL,
    cancelled_at TEXT
  );
  CREATE INDEX idx_errand_user ON errands(user_id, id);

  CREATE TABLE runs (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,                     -- 对外不可猜测
    user_id TEXT NOT NULL REFERENCES users(id),
    status TEXT NOT NULL,
    title TEXT NOT NULL,
    provider TEXT,
    model TEXT,
    question TEXT,
    error TEXT,                                  -- JSON ApiError
    model_note TEXT,
    usage TEXT NOT NULL DEFAULT '{"prompt_tokens":0,"completion_tokens":0,"total_tokens":0,"model_calls":0}',
    duration_ms INTEGER NOT NULL DEFAULT 0,
    turns_used INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    finished_at TEXT,
    receipt TEXT                                 -- JSON 最近一次成功回执
  );
  CREATE INDEX idx_runs_user ON runs(user_id, seq);

  CREATE TABLE run_steps (
    run_seq INTEGER NOT NULL REFERENCES runs(seq),
    seq INTEGER NOT NULL,
    type TEXT NOT NULL,
    status TEXT NOT NULL,                        -- ok | error | info
    summary TEXT NOT NULL,
    data TEXT NOT NULL DEFAULT '{}',
    duration_ms INTEGER,
    created_at TEXT NOT NULL,
    PRIMARY KEY (run_seq, seq)
  ) WITHOUT ROWID;

  CREATE TABLE run_batches (
    id INTEGER PRIMARY KEY,
    run_seq INTEGER NOT NULL REFERENCES runs(seq),
    batch_no INTEGER NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    plan_digest TEXT NOT NULL,
    status TEXT NOT NULL,                        -- active | consumed | failed | superseded | cancelled
    result TEXT,                                 -- JSON：第一次确认的结果（幂等回放用）
    http_status INTEGER,
    created_at TEXT NOT NULL,
    settled_at TEXT,
    UNIQUE (run_seq, batch_no)
  );

  CREATE TABLE pending_actions (
    id INTEGER PRIMARY KEY,
    run_seq INTEGER NOT NULL REFERENCES runs(seq),
    batch_id INTEGER NOT NULL REFERENCES run_batches(id),
    position INTEGER NOT NULL,
    action_type TEXT NOT NULL,
    params TEXT NOT NULL,
    status TEXT NOT NULL,                        -- pending | executed | failed | superseded | cancelled | abandoned
    error TEXT,
    result TEXT,
    created_at TEXT NOT NULL,
    settled_at TEXT
  );
  CREATE INDEX idx_pending_batch ON pending_actions(batch_id, position);

  CREATE TABLE idempotency_keys (
    key TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    scope TEXT NOT NULL,
    result TEXT NOT NULL,                        -- JSON
    created_at TEXT NOT NULL
  );
  CREATE INDEX idx_idem_user ON idempotency_keys(user_id, scope);
  `,
  // v2：Agent 对话上下文跨 NEEDS_INPUT / 重启保存在同一 run。
  `ALTER TABLE runs ADD COLUMN conversation TEXT NOT NULL DEFAULT '[]';`,
  // v3：跑腿可以由其他同学接单；接单人和时间保存在原记录上。
  `ALTER TABLE errands ADD COLUMN accepted_by TEXT REFERENCES users(id);
   ALTER TABLE errands ADD COLUMN accepted_at TEXT;`,
  // v4：人工流程也需要真实联系信息、取件信息和跑腿细节；手机号 / 取件码只对相关人可见。
  `ALTER TABLE reservations ADD COLUMN contact_phone TEXT NOT NULL DEFAULT '';
   ALTER TABLE reservations ADD COLUMN note TEXT NOT NULL DEFAULT '';
   ALTER TABLE errands ADD COLUMN contact_phone TEXT NOT NULL DEFAULT '';
   ALTER TABLE errands ADD COLUMN pickup_code TEXT NOT NULL DEFAULT '';
   ALTER TABLE errands ADD COLUMN item_category TEXT NOT NULL DEFAULT '其他';
   ALTER TABLE errands ADD COLUMN item_size TEXT NOT NULL DEFAULT '普通';
   ALTER TABLE errands ADD COLUMN handoff TEXT NOT NULL DEFAULT '当面交付';
   ALTER TABLE errands ADD COLUMN fragile INTEGER NOT NULL DEFAULT 0;`,
  // v5：全站共用、按 Asia/Shanghai 自然日计数的模型上游请求额度（失败重试也占一次）。
  `CREATE TABLE model_daily_usage (
    day TEXT PRIMARY KEY,
    calls INTEGER NOT NULL DEFAULT 0 CHECK (calls >= 0),
    updated_at TEXT NOT NULL
  );`,
  // v6：个人网站“小小派”的独立全站每日问题额度（不是模型上游请求数）。
  `CREATE TABLE xiaopiaopai_daily_usage (
    day TEXT PRIMARY KEY,
    calls INTEGER NOT NULL DEFAULT 0 CHECK (calls >= 0),
    updated_at TEXT NOT NULL
  );`,
];

export function openDb(file: string | ':memory:'): Db {
  if (file !== ':memory:') {
    fs.mkdirSync(path.dirname(file), { recursive: true });
  }
  const raw = new DatabaseSync(file, { timeout: 5000 });
  raw.exec('PRAGMA journal_mode = WAL');
  raw.exec('PRAGMA foreign_keys = ON');
  const db = new Db(raw);
  migrate(db);
  return db;
}

function migrate(db: Db): void {
  const current = Number(db.get<{ user_version: number }>('PRAGMA user_version')?.user_version ?? 0);
  for (let v = current; v < MIGRATIONS.length; v++) {
    const next = v + 1;
    db.tx(() => {
      db.exec(MIGRATIONS[v]!);
      db.raw.exec(`PRAGMA user_version = ${next}`);
    });
  }
}
