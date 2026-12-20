// 散列与随机 token。会话 token、确认 token 只存 SHA-256，不存原文。
import { createHash, randomBytes } from 'node:crypto';

export function sha256(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}

/** 用于会话 Cookie、确认 token 等不需要人读的随机值 */
export function randomToken(bytes = 18): string {
  return randomBytes(bytes).toString('base64url');
}

/** 对外不可猜测的 id（run 等） */
export function randomHex(bytes = 12): string {
  return randomBytes(bytes).toString('hex');
}

/** 4 位演示身份码，只用于页面展示 */
export function shortCode(bytes = 2): string {
  return randomBytes(bytes).toString('hex').toUpperCase();
}
