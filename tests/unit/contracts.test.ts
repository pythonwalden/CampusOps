import { describe, expect, it } from 'vitest';
import { toolSchemas } from '../../shared/schemas';
import { TOOL_NAMES, TOOL_SPECS, WRITE_TOOL_NAMES, toolDefinitions } from '../../shared/tools';
import { confirmBody, messageBody } from '../../shared/api';

describe('契约：给模型的工具定义', () => {
  const defs = toolDefinitions();
  const byName = Object.fromEntries(defs.map((d) => [d.function.name, d]));

  it('注册了 8 个业务工具 + ask_user', () => {
    expect(TOOL_NAMES).toEqual([
      'list_rooms',
      'get_room',
      'list_my_reservations',
      'list_my_errands',
      'reserve_room',
      'cancel_reservation',
      'create_errand',
      'cancel_errand',
      'ask_user',
    ]);
    expect(WRITE_TOOL_NAMES).toEqual(['reserve_room', 'cancel_reservation', 'create_errand', 'cancel_errand']);
    expect(TOOL_SPECS.ask_user.kind).toBe('ask');
    expect(defs).toHaveLength(9);
  });

  it('每个定义都是 function 类型、没有 $schema、禁止多余字段', () => {
    for (const d of defs) {
      expect(d.type).toBe('function');
      expect(d.function.parameters).not.toHaveProperty('$schema');
      expect(d.function.parameters.additionalProperties).toBe(false);
      expect(d.function.description.length).toBeGreaterThan(10);
    }
  });

  it('reserve_room：purpose 与其余五个字段都是必填', () => {
    const params = byName.reserve_room!.function.parameters as {
      required: string[];
      properties: Record<string, Record<string, unknown>>;
    };
    expect(params.required.sort()).toEqual(
      ['date', 'end', 'party_size', 'purpose', 'room_id', 'start'].sort(),
    );
    expect(params.properties.party_size).toMatchObject({ type: 'integer', minimum: 1 });
    expect(params.properties.date).toHaveProperty('pattern');
  });

  it('list_rooms：amenities 可选，其余必填', () => {
    const params = byName.list_rooms!.function.parameters as { required: string[] };
    expect(params.required.sort()).toEqual(['date', 'end', 'min_capacity', 'start']);
  });

  it('create_errand：deadline 必填且带格式约束', () => {
    const params = byName.create_errand!.function.parameters as {
      required: string[];
      properties: Record<string, Record<string, unknown>>;
    };
    expect(params.required.sort()).toEqual(
      ['deadline', 'dropoff', 'item', 'pickup', 'reward_yuan'].sort(),
    );
    expect(params.properties.deadline).toHaveProperty('pattern');
  });
});

describe('契约：工具参数校验（服务端这一侧）', () => {
  const reserve = toolSchemas.reserve_room;
  const base = {
    room_id: 'r-b1-201',
    date: '2026-12-21',
    start: '16:00',
    end: '18:00',
    party_size: 4,
    purpose: '小组讨论',
  };

  it('完整参数通过', () => {
    expect(reserve.safeParse(base).success).toBe(true);
  });

  it('purpose 缺失、空白都拒绝——没有静默默认值', () => {
    const { purpose: _p, ...noPurpose } = base;
    expect(reserve.safeParse(noPurpose).success).toBe(false);
    expect(reserve.safeParse({ ...base, purpose: '   ' }).success).toBe(false);
    expect(reserve.safeParse({ ...base, purpose: '' }).success).toBe(false);
  });

  it('日期、时间、人数的类型与格式都受约束', () => {
    expect(reserve.safeParse({ ...base, date: '2026-13-40' }).success).toBe(false);
    expect(reserve.safeParse({ ...base, start: '4pm' }).success).toBe(false);
    expect(reserve.safeParse({ ...base, party_size: 4.5 }).success).toBe(false);
    expect(reserve.safeParse({ ...base, party_size: 0 }).success).toBe(false);
  });

  it('多余字段会被丢弃而不是透传', () => {
    const r = reserve.safeParse({ ...base, user_id: 'someone-else', confirmed: true });
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data).not.toHaveProperty('user_id');
      expect(r.data).not.toHaveProperty('confirmed');
    }
  });

  it('create_errand：deadline 必填，跑腿费范围与两位小数', () => {
    const errand = toolSchemas.create_errand;
    const ok = {
      pickup: '图书馆',
      dropoff: 'A03 公寓',
      item: '一份材料',
      reward_yuan: 6,
      deadline: '2026-12-21T17:30',
    };
    expect(errand.safeParse(ok).success).toBe(true);
    const { deadline: _d, ...noDeadline } = ok;
    expect(errand.safeParse(noDeadline).success).toBe(false);
    expect(errand.safeParse({ ...ok, deadline: '17:30' }).success).toBe(false);
    expect(errand.safeParse({ ...ok, reward_yuan: 6.333 }).success).toBe(false);
    expect(errand.safeParse({ ...ok, reward_yuan: 0.1 }).success).toBe(false);
    expect(errand.safeParse({ ...ok, reward_yuan: 6.5 }).success).toBe(true);
    expect(errand.safeParse({ ...ok, pickup: '' }).success).toBe(false);
  });

  it('list_rooms 的设施取值受枚举限制', () => {
    const r = toolSchemas.list_rooms.safeParse({
      date: '2026-12-21',
      start: '15:00',
      end: '17:00',
      min_capacity: 4,
      amenities: ['插座'],
    });
    expect(r.success).toBe(false);
    expect(
      toolSchemas.list_rooms.safeParse({
        date: '2026-12-21',
        start: '15:00',
        end: '17:00',
        min_capacity: 4,
        amenities: ['outlets'],
      }).success,
    ).toBe(true);
  });
});

describe('契约：HTTP 请求体', () => {
  it('message 不能为空、不能超长', () => {
    expect(messageBody.safeParse({ message: '明天下午约个研讨间' }).success).toBe(true);
    expect(messageBody.safeParse({ message: '' }).success).toBe(false);
    expect(messageBody.safeParse({ message: '   ' }).success).toBe(false);
    expect(messageBody.safeParse({}).success).toBe(false);
    expect(messageBody.safeParse({ message: 'x'.repeat(2001) }).success).toBe(false);
  });

  it('confirmation_token 长度受限', () => {
    expect(confirmBody.safeParse({ confirmation_token: 'a'.repeat(24) }).success).toBe(true);
    expect(confirmBody.safeParse({ confirmation_token: 'short' }).success).toBe(false);
    expect(confirmBody.safeParse({}).success).toBe(false);
  });
});
