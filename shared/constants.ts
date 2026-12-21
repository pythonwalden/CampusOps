// 全端共享的业务常量。不依赖 zod，前端可以直接 import。

export const TZ = 'Asia/Shanghai';
/** 场地开放时间（分钟） */
export const OPEN_MIN = 8 * 60;
export const CLOSE_MIN = 22 * 60;
/** 预约时间步进（分钟） */
export const TIME_STEP_MIN = 30;
/** 可约范围：今天起 7 天（含今天） */
export const BOOKING_HORIZON_DAYS = 7;
/** 单次预约最长时长（分钟） */
export const MAX_BOOKING_MIN = 4 * 60;
/** 一次规划里最多的模型轮次 */
export const MAX_MODEL_TURNS = 8;
export const MAX_MESSAGE_CHARS = 2000;
/** 限流：按 IP + 会话 */
export const RATE_LIMIT_PER_MINUTE = 6;
export const RATE_LIMIT_PER_HOUR = 30;
/** 全站合计、每个 Asia/Shanghai 自然日最多真正发出的模型上游请求数（含自动重试） */
export const DAILY_MODEL_CALL_LIMIT = 5;

/** 个人网站里的“小小派”：全站所有访客合计、每个自然日最多回答的问题数（与 CampusOps 的 5 次桶独立） */
export const XIAOPAIPAI_DAILY_QUESTION_LIMIT = 10;
export const XIAOPAIPAI_QUESTION_MAX_CHARS = 200;
export const XIAOPAIPAI_HISTORY_LIMIT = 6;
export const XIAOPAIPAI_HISTORY_ITEM_MAX_CHARS = 300;

export const AMENITIES = ['outlets', 'whiteboard', 'screen', 'projector'] as const;
export type Amenity = (typeof AMENITIES)[number];
export const AMENITY_LABELS: Record<Amenity, string> = {
  outlets: '插座',
  whiteboard: '白板',
  screen: '大屏',
  projector: '投影',
};

export const RUN_STATUSES = [
  'PLANNING',
  'NEEDS_INPUT',
  'AWAITING_CONFIRMATION',
  'EXECUTING',
  'SUCCEEDED',
  'BLOCKED',
  'FAILED',
  'CANCELLED',
] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

/** 规划进行中的状态：此时不接受新的 message */
export const BUSY_STATUSES: ReadonlySet<RunStatus> = new Set<RunStatus>(['PLANNING', 'EXECUTING']);

export const PENDING_STATUSES = [
  'pending',
  'executed',
  'failed',
  'superseded',
  'cancelled',
  'abandoned',
] as const;
export type PendingStatus = (typeof PENDING_STATUSES)[number];

export const STEP_TYPES = [
  'user',
  'assistant',
  'tool_call',
  'tool_result',
  'validation',
  'pending',
  'confirmation',
  'commit',
  'error',
  'system',
] as const;
export type StepType = (typeof STEP_TYPES)[number];

/** 预约单号：RSV-YYYYMMDD-NNNN；跑腿单号：ERR-YYYYMMDD-NNNN */
export const RESERVATION_CODE_RE = /^RSV-\d{8}-\d{4,}$/;
export const ERRAND_CODE_RE = /^ERR-\d{8}-\d{4,}$/;
