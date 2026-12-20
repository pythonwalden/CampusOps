import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

/** 建一个临时目录，测试结束自动删除（Windows 上文件句柄释放有延迟，所以带重试）。 */
export function tempDir(prefix = 'campusops-test-'): string {
  return mkdtempSync(path.join(tmpdir(), prefix));
}

export function removeDir(dir: string): void {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      rmSync(dir, { recursive: true, force: true });
      return;
    } catch {
      // 句柄尚未释放，稍后重试
    }
  }
  rmSync(dir, { recursive: true, force: true });
}

/** 固定时钟：now 为 ISO 字符串，按 Asia/Shanghai 解释。 */
export function fixedNow(iso: string): () => Date {
  const d = new Date(iso);
  return () => d;
}
