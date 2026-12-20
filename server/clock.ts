// Asia/Shanghai 的时间工具。预约统一存“日期字符串 + 当天分钟数”，不做时区换算。
import {
  BOOKING_HORIZON_DAYS,
  OPEN_MIN,
  CLOSE_MIN,
  TIME_STEP_MIN,
  TZ,
} from '../shared/constants';

const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000; // 上海自 1991 年起无夏令时，固定 +8

const datePartsFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const timePartsFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function partsToMap(parts: Intl.DateTimeFormatPart[]): Record<string, string> {
  const m: Record<string, string> = {};
  for (const p of parts) m[p.type] = p.value;
  return m;
}

/** 服务器“今天”（Asia/Shanghai），YYYY-MM-DD */
export function todayStr(now: Date = new Date()): string {
  const p = partsToMap(datePartsFmt.formatToParts(now));
  return `${p.year}-${p.month}-${p.day}`;
}

/** 当前时刻折算成上海当天第几分钟 */
export function nowMinutes(now: Date = new Date()): number {
  const p = partsToMap(timePartsFmt.formatToParts(now));
  return Number(p.hour) * 60 + Number(p.minute);
}

export function isValidDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m! - 1 && dt.getUTCDate() === d;
}

function dateUtcMs(s: string): number {
  const [y, m, d] = s.split('-').map(Number);
  return Date.UTC(y!, m! - 1, d!);
}

export function addDays(date: string, n: number): string {
  const dt = new Date(dateUtcMs(date) + n * 86400000);
  return dt.toISOString().slice(0, 10);
}

/** to - date 的天数差 */
export function dayDiff(date: string, to: string): number {
  return Math.round((dateUtcMs(to) - dateUtcMs(date)) / 86400000);
}

/** 可约的最后一天（含） */
export function horizonEnd(today: string): string {
  return addDays(today, BOOKING_HORIZON_DAYS - 1);
}

export function dateInRange(date: string, today: string): boolean {
  const diff = dayDiff(today, date);
  return diff >= 0 && diff < BOOKING_HORIZON_DAYS;
}

/** 周几：1=周一 … 7=周日 */
export function weekdayIndex(date: string): number {
  const idx = new Date(dateUtcMs(date)).getUTCDay(); // 0=周日
  return idx === 0 ? 7 : idx;
}

const WEEKDAY_CN = ['', '一', '二', '三', '四', '五', '六', '日'] as const;
export function weekdayCn(date: string): string {
  return `周${WEEKDAY_CN[weekdayIndex(date)]}`;
}

/** 严格的 HH:MM → 当天分钟数；不合法返回 null */
export function parseHHMM(s: string): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(s);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

export function fmtHHMM(min: number): string {
  const h = Math.floor(min / 60);
  const mm = min % 60;
  return `${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function isOnStep(min: number): boolean {
  return min % TIME_STEP_MIN === 0;
}

/** 把当天分钟向上取整到下一个步进点 */
export function ceilToStep(min: number): number {
  const r = Math.ceil(min / TIME_STEP_MIN) * TIME_STEP_MIN;
  return Math.max(OPEN_MIN, Math.min(CLOSE_MIN, r));
}

export function withinOpenHours(start: number, end: number, open = OPEN_MIN, close = CLOSE_MIN): boolean {
  return open <= start && end <= close && start < end;
}

/** 日期 + 分钟 → 上海当地时刻对应的 epoch 毫秒 */
export function shanghaiEpochMs(date: string, minutes: number): number {
  return dateUtcMs(date) + minutes * 60000 - SHANGHAI_OFFSET_MS;
}

/** 解析 YYYY-MM-DDTHH:MM；非法返回 null */
export function parseLocalDateTime(
  s: string,
): { date: string; minutes: number; epochMs: number } | null {
  const m = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d)$/.exec(s);
  if (!m) return null;
  const date = m[1]!;
  if (!isValidDate(date)) return null;
  const minutes = Number(m[2]) * 60 + Number(m[3]);
  return { date, minutes, epochMs: shanghaiEpochMs(date, minutes) };
}

export function fmtLocalDateTime(date: string, minutes: number): string {
  return `${date}T${fmtHHMM(minutes)}`;
}

export function fmtDateTimeCn(now: Date = new Date()): string {
  return `${todayStr(now)} ${fmtHHMM(nowMinutes(now))}`;
}

export function nowIso(now: Date = new Date()): string {
  return now.toISOString();
}
