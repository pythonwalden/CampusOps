// 全站共享的模型调用额度：数据库里每个自然日只有一行，所有用户、所有入口共用。
// reserveModelCall 是一条 UPSERT 语句，条件更新保证并发请求也不能把当天计数推过上限。
import type { Db } from '../db';
import type { DailyModelQuota } from '../../shared/api';
import { DAILY_MODEL_CALL_LIMIT } from '../../shared/constants';
import { LlmError } from '../../shared/llm';
import { todayStr } from '../clock';

export const DAILY_MODEL_QUOTA_MESSAGE =
  `今日 AI 调用额度已用完（全站每天 ${DAILY_MODEL_CALL_LIMIT} 次），明天再来；手册问答、人工预约和跑腿不受影响。`;

/** 只读查看当天额度；未使用过时为 0 / 5。 */
export function getDailyModelQuota(db: Db, now: Date): DailyModelQuota {
  const date = todayStr(now);
  const row = db.get<{ calls: number }>('SELECT calls FROM model_daily_usage WHERE day=?', date);
  const used = Number(row?.calls ?? 0);
  return { date, limit: DAILY_MODEL_CALL_LIMIT, used, remaining: Math.max(0, DAILY_MODEL_CALL_LIMIT - used) };
}

/** 原子占用一次模型上游请求额度；第五次之后（或已用尽时）返回 false，且不再改动计数。 */
export function reserveModelCall(db: Db, now: Date): boolean {
  const date = todayStr(now);
  const result = db.run(
    `INSERT INTO model_daily_usage(day, calls, updated_at) VALUES(?, 1, ?)
     ON CONFLICT(day) DO UPDATE SET calls = calls + 1, updated_at = excluded.updated_at
     WHERE calls < ?`,
    date,
    now.toISOString(),
    DAILY_MODEL_CALL_LIMIT,
  );
  return result.changes === 1;
}

/** 在真正联网之前调用：额度用尽就抛 LlmError('budget')，调用方不会发出上游请求。 */
export function reserveModelCallOrThrow(db: Db, now: Date): void {
  if (!reserveModelCall(db, now)) throw new LlmError('budget', DAILY_MODEL_QUOTA_MESSAGE, false);
}

export function isDailyQuotaError(error: unknown): boolean {
  return error instanceof LlmError && error.kind === 'budget';
}
