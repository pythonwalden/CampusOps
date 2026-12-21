// 个人网站“小小派”的全站每日提问额度。与 CampusOps 的 5 次模型调用额度分表、分开计。
// reserveXiaopiaopaiQuestion 是一条条件 UPSERT，并发请求也不能把当天计数推过 10。
import type { Db } from '../db';
import type { XiaopiaopaiQuota } from '../../shared/api';
import { XIAOPAIPAI_DAILY_QUESTION_LIMIT } from '../../shared/constants';
import { todayStr } from '../clock';

export const XIAOPAIPAI_QUOTA_MESSAGE =
  `小小派今天已经回答完 ${XIAOPAIPAI_DAILY_QUESTION_LIMIT} 个问题啦，明天再来找我玩吧。`;

export function getXiaopiaopaiQuota(db: Db, now: Date): XiaopiaopaiQuota {
  const date = todayStr(now);
  const row = db.get<{ calls: number }>('SELECT calls FROM xiaopiaopai_daily_usage WHERE day=?', date);
  const used = Number(row?.calls ?? 0);
  return {
    date,
    limit: XIAOPAIPAI_DAILY_QUESTION_LIMIT,
    used,
    remaining: Math.max(0, XIAOPAIPAI_DAILY_QUESTION_LIMIT - used),
  };
}

/** 原子预占一个“访客问题”。第 11 个返回 false，且不改动计数。 */
export function reserveXiaopiaopaiQuestion(db: Db, now: Date): boolean {
  const date = todayStr(now);
  const result = db.run(
    `INSERT INTO xiaopiaopai_daily_usage(day, calls, updated_at) VALUES(?, 1, ?)
     ON CONFLICT(day) DO UPDATE SET calls = calls + 1, updated_at = excluded.updated_at
     WHERE calls < ?`,
    date,
    now.toISOString(),
    XIAOPAIPAI_DAILY_QUESTION_LIMIT,
  );
  return result.changes === 1;
}
