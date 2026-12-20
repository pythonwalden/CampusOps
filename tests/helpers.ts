import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

/** 建一个临时目录，测试结束自动删除（Windows 上文件句柄释放有延迟，所以带重试）。 */
export function tempDir(prefix = 'campusops-test-'): string {
  return mkdtempSync(path.join(tmpdir(), prefix));
}

function sleepMs(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** 删除临时目录。Windows 上 SQLite 句柄释放有延迟，所以带等待重试。 */
export function removeDir(dir: string): void {
  let lastError: unknown;
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      rmSync(dir, { recursive: true, force: true });
      return;
    } catch (e) {
      lastError = e;
      sleepMs(50);
    }
  }
  rmSync(dir, { recursive: true, force: true });
  void lastError;
}

/** 固定时钟：now 为 ISO 字符串，按 Asia/Shanghai 解释。 */
export function fixedNow(iso: string): () => Date {
  const d = new Date(iso);
  return () => d;
}
