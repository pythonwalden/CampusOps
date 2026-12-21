// HTTP 接口契约：请求体用 zod 在服务端校验；响应 DTO 用 TS 类型，前后端共用这一份。
import { z } from 'zod';
import type { PendingStatus, RunStatus, StepType } from './constants';
import { toolSchemas, type ToolName } from './schemas';
import {
  MAX_MESSAGE_CHARS,
  XIAOPAIPAI_HISTORY_ITEM_MAX_CHARS,
  XIAOPAIPAI_HISTORY_LIMIT,
  XIAOPAIPAI_QUESTION_MAX_CHARS,
} from './constants';

// ---------- 请求 ----------

export const messageBody = z.object({
  message: z.string().trim().min(1, '消息不能为空').max(MAX_MESSAGE_CHARS, `消息最多 ${MAX_MESSAGE_CHARS} 字`),
});
export type MessageBody = z.infer<typeof messageBody>;

export const confirmBody = z.object({
  confirmation_token: z.string().min(16, '确认 token 格式不对').max(200),
});
export type ConfirmBody = z.infer<typeof confirmBody>;

export const emptyBody = z.object({}).passthrough();

// 手工办事表单：与 Agent 使用同一套字段约束，但不走确认/运行记录。
// 联系方式是人工场景的必填项；模型工具那边保持可选，避免旧测试 / 旧对话被迫编造手机号。
export const manualReservationBody = toolSchemas.reserve_room.extend({
  contact_phone: toolSchemas.reserve_room.shape.contact_phone.unwrap(),
});
export type ManualReservationBody = z.infer<typeof manualReservationBody>;
export const manualErrandBody = toolSchemas.create_errand.extend({
  contact_phone: toolSchemas.create_errand.shape.contact_phone.unwrap(),
});
export type ManualErrandBody = z.infer<typeof manualErrandBody>;

export const advisorBody = z.object({
  question: z.string().trim().min(2, '问题至少写 2 个字').max(300, '问题最多 300 字'),
});
export type AdvisorBody = z.infer<typeof advisorBody>;

// 个人网站里的“小小派”。它是独立于 CampusOps 的公开问答，所以不要求登录会话。
export const xiaopiaopaiChatBody = z.object({
  question: z.string().trim().min(1, '问题不能为空').max(XIAOPAIPAI_QUESTION_MAX_CHARS, `问题最多 ${XIAOPAIPAI_QUESTION_MAX_CHARS} 字`),
  history: z.array(z.object({
    role: z.enum(['user', 'assistant']),
    content: z.string().trim().min(1, '对话内容不能为空').max(XIAOPAIPAI_HISTORY_ITEM_MAX_CHARS, `每条对话最多 ${XIAOPAIPAI_HISTORY_ITEM_MAX_CHARS} 字`),
  })).max(XIAOPAIPAI_HISTORY_LIMIT, `最多携带 ${XIAOPAIPAI_HISTORY_LIMIT} 条上下文`).default([]),
}).strict();
export type XiaopiaopaiChatBody = z.infer<typeof xiaopiaopaiChatBody>;

// ---------- 错误信封 ----------

export interface ApiError {
  code: string;
  message: string;
  details?: unknown;
}
export interface ApiErrorBody {
  error: ApiError;
}

// ---------- Run 视图 ----------

export interface Usage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  model_calls: number;
}

export interface StepDto {
  seq: number;
  type: StepType;
  status: 'ok' | 'error' | 'info';
  summary: string;
  data: unknown;
  duration_ms: number | null;
  created_at: string;
}

export interface PendingActionDto {
  id: string;
  position: number;
  action_type: ToolName;
  params: unknown;
  status: PendingStatus;
  error?: ApiError | null;
}

export interface ReservationView {
  reservation_id: string;
  room_id: string;
  room_name: string;
  location: string;
  date: string;
  start: string;
  end: string;
  party_size: number;
  purpose: string;
  contact_phone: string;
  note: string;
  status: 'active' | 'cancelled';
  created_at: string;
  cancelled_at: string | null;
  /** 经确认写入的记录带 run 编号；种子占用为 null */
  run_seq: number | null;
}

export interface ErrandView {
  errand_id: string;
  pickup: string;
  dropoff: string;
  item: string;
  reward_yuan: number;
  deadline: string;
  note: string;
  status: 'open' | 'accepted' | 'cancelled';
  created_at: string;
  cancelled_at: string | null;
  run_seq: number | null;
  owner_id: string;
  owner_name: string;
  accepted_by: string | null;
  accepted_by_name: string | null;
  accepted_at: string | null;
  contact_phone: string | null;
  pickup_code: string | null;
  item_category: string;
  item_size: string;
  handoff: string;
  fragile: boolean;
}

export interface AdvisorReference {
  id: string;
  title: string;
}

/** 全站共享的模型调用额度（Asia/Shanghai 自然日，次日零点重置） */
export interface DailyModelQuota {
  date: string;
  limit: number;
  used: number;
  remaining: number;
}

export interface AdvisorView {
  answer: string;
  mode: 'model' | 'handbook';
  references: AdvisorReference[];
  notice: string;
  dailyQuota: DailyModelQuota;
}

/** 小小派独立的全站每日问题额度，不与小航的 5 次模型调用额度共用。 */
export interface XiaopiaopaiQuota {
  date: string;
  limit: number;
  used: number;
  remaining: number;
}
export interface XiaopiaopaiQuotaView {
  quota: XiaopiaopaiQuota;
}
export interface XiaopiaopaiChatResponse {
  answer: string;
  model: string | null;
  quota: XiaopiaopaiQuota;
}

/** 确认后由服务端按数据库行生成的回执（不经过模型） */
export interface Receipt {
  committed_at: string;
  run_seq: number;
  reservations: ReservationView[];
  errands: ErrandView[];
  text: string;
}

export interface RunDto {
  run_id: string;
  seq: number;
  status: RunStatus;
  title: string;
  provider: string | null;
  model: string | null;
  created_at: string;
  updated_at: string;
  finished_at: string | null;
  usage: Usage;
  duration_ms: number;
  turns_used: number;
  /** NEEDS_INPUT 时 Agent 最新的提问 */
  question: string | null;
  error: ApiError | null;
  /** 最后一条模型说明。只是“方案”，不是事实 */
  model_note: string | null;
}

export interface RunView {
  run: RunDto;
  steps: StepDto[];
  pending_actions: PendingActionDto[];
  /** 仅在 AWAITING_CONFIRMATION 且属于本会话时返回 */
  confirmation_token: string | null;
  /** 最近一次成功提交的回执 */
  receipt: Receipt | null;
  /** real = 真实模型；mock = 脚本化模拟模型（仅本地演示/测试） */
  llm_mode: 'real' | 'mock';
}

export interface RunCreated {
  run_id: string;
  seq: number;
  status: RunStatus;
  steps: StepDto[];
}

export interface ConfirmSucceeded {
  status: 'succeeded';
  run_id: string;
  receipt: Receipt;
  /** 为 true 表示这是重复确认，返回的是第一次的结果 */
  replayed: boolean;
}

export interface ConfirmFailed {
  error: ApiError & {
    code: 'confirm_failed';
    details: {
      rolled_back: true;
      failed_action: { position: number; action_type: ToolName; error: ApiError };
      actions: Array<{ position: number; action_type: ToolName; status: PendingStatus }>;
    };
  };
}

export interface SessionView {
  user: { id: string; display_name: string };
  /** true 表示这次请求新建了演示身份 */
  created: boolean;
}

export interface HealthView {
  ok: true;
  version: string;
  llm: { provider: 'openai' | 'mock'; configured: boolean; model: string | null };
  time: { now: string; today: string; tz: string };
  dailyQuota: DailyModelQuota;
}

export type AvailabilityBlockState = 'free' | 'busy' | 'past';

export interface AvailabilityBlock {
  start: string;
  end: string;
  state: AvailabilityBlockState;
}

export interface AvailabilityRoom {
  id: string;
  name: string;
  kind: string;
  capacity: number;
  amenities: string[];
  location: string;
  blocks: AvailabilityBlock[];
}

export interface AvailabilityView {
  date: string;
  today: string;
  open: string;
  close: string;
  source: 'synthetic';
  rooms: AvailabilityRoom[];
}
