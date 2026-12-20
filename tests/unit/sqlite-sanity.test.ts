import { afterAll, describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { removeDir, tempDir } from '../helpers';

// 环境自检：本机 Node 内置 SQLite 真的能开文件库、开事务、触发唯一约束。
describe('node:sqlite 环境', () => {
  const dir = tempDir();
  afterAll(() => removeDir(dir));

  it('文件库可写、可读、唯一约束生效', () => {
    const db = new DatabaseSync(path.join(dir, 'sanity.db'), { timeout: 3000 });
    db.exec('CREATE TABLE t (id TEXT PRIMARY KEY, v INTEGER NOT NULL)');
    db.prepare('INSERT INTO t VALUES (?, ?)').run('a', 1);
    expect(db.prepare('SELECT v FROM t WHERE id = ?').get('a')).toMatchObject({ v: 1 });

    expect(() => db.prepare('INSERT INTO t VALUES (?, ?)').run('a', 2)).toThrowError(
      /UNIQUE constraint failed/,
    );

    db.exec('BEGIN IMMEDIATE');
    db.prepare('UPDATE t SET v = 9 WHERE id = ?').run('a');
    db.exec('ROLLBACK');
    expect(db.prepare('SELECT v FROM t WHERE id = ?').get('a')).toMatchObject({ v: 1 });
    db.close();
  });
});
