// 工具参数 schema：服务端校验模型入参、生成给模型的 JSON Schema，都用这一份。
import { z } from 'zod';
import { AMENITIES } from './constants';

/** 形状对但日历上不存在的日期（2026-02-30）也要拒绝 */
function isCalendarDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m! - 1 && dt.getUTCDate() === d;
}

export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, '日期需要是 YYYY-MM-DD')
  .refine(isCalendarDate, '这不是一个真实存在的日期')
  .describe('日期，格式 YYYY-MM-DD（Asia/Shanghai）。只接受今天起 7 天内');

export const hhmm = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, '时间需要是 HH:MM')
  .describe('时间，24 小时制 HH:MM，分钟必须是 00 或 30');

const room_id = z.string().min(1).describe('场地 id，取自 list_rooms / get_room 的结果，不要自己编造');
const party_size = z.number().int().min(1).max(50).describe('使用人数');

export const rewardYuan = z
  .number()
  .min(0.5, '跑腿费至少 0.5 元')
  .max(200, '跑腿费最多 200 元')
  .refine((v) => Math.abs(Math.round(v * 100) - v * 100) < 1e-6, '跑腿费最多两位小数')
  .describe('跑腿费，单位：元');

export const localDateTime = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/, '截止时间需要是 YYYY-MM-DDTHH:MM')
  .describe('截止时间，必填，格式 YYYY-MM-DDTHH:MM（必须带明确日期，Asia/Shanghai）。用户没说就先问');

export const contactPhone = z
  .string()
  .trim()
  .regex(/^1[3-9]\d{9}$/, '请填写 11 位手机号')
  .describe('联系手机号，11 位。仅发布者与接单的同学可见');

export const errandCategories = ['快递包裹', '餐食饮品', '文件资料', '药品', '其他'] as const;
export const errandSizes = ['小巧', '普通', '较大', '不规则'] as const;
export const errandHandoffs = ['当面交付', '放指定位置', '放门卫/前台', '其他'] as const;

export const toolSchemas = {
  list_rooms: z.object({
    date: isoDate,
    start: hhmm.describe('开始时间'),
    end: hhmm.describe('结束时间（不含）'),
    min_capacity: z.number().int().min(1).max(50).describe('至少容纳的人数'),
    amenities: z.array(z.enum(AMENITIES)).optional().describe('必须具备的设施，可多个'),
  }),
  get_room: z.object({
    room_id,
    date: isoDate.describe('要查看哪一天的空闲时段'),
  }),
  list_my_reservations: z.object({}),
  list_my_errands: z.object({}),
  reserve_room: z.object({
    room_id,
    date: isoDate,
    start: hhmm.describe('开始时间'),
    end: hhmm.describe('结束时间（不含）'),
    party_size,
    purpose: z.string().trim().min(1, '用途必填').max(60).describe('用途，必填。用户没说就先用 ask_user 问，不要编造'),
    contact_phone: contactPhone.optional(),
    note: z.string().trim().max(120).optional().describe('预约备注，可省略，如无障碍需求、携带设备'),
  }),
  cancel_reservation: z.object({
    reservation_id: z
      .string()
      .min(1)
      .describe('预约单号，形如 RSV-YYYYMMDD-NNNN。不确定是哪一单时先用 list_my_reservations 查'),
  }),
  create_errand: z.object({
    pickup: z.string().trim().min(1, '取件地点必填').max(40).describe('取件地点'),
    dropoff: z.string().trim().min(1, '送达地点必填').max(40).describe('送达地点'),
    item: z.string().trim().min(1, '物品必填').max(80).describe('取送什么'),
    reward_yuan: rewardYuan,
    deadline: localDateTime,
    note: z.string().trim().max(120).optional().describe('备注，可省略'),
    contact_phone: contactPhone.optional(),
    pickup_code: z.string().trim().max(30).optional().describe('取件码 / 取餐号 / 取药号，只有发布者和接单同学能看见'),
    item_category: z.enum(errandCategories).optional().describe('物品类别'),
    item_size: z.enum(errandSizes).optional().describe('物品大小'),
    handoff: z.enum(errandHandoffs).optional().describe('交付方式'),
    fragile: z.boolean().optional().describe('是否易碎、需要小心拿'),
  }),
  cancel_errand: z.object({
    errand_id: z.string().min(1).describe('跑腿单号，形如 ERR-YYYYMMDD-NNNN。不确定是哪一单时先用 list_my_errands 查'),
  }),
  ask_user: z.object({
    question: z.string().trim().min(1).max(300).describe('向用户提的问题，一次把缺失的信息问全'),
    missing: z.array(z.string()).optional().describe('缺失的字段名'),
  }),
} as const;

export type ToolName = keyof typeof toolSchemas;
export type ToolParams = { [K in ToolName]: z.infer<(typeof toolSchemas)[K]> };
