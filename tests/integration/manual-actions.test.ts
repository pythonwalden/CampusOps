import { afterEach, beforeEach, expect, it } from 'vitest';
import path from 'node:path';
import { openDb, type Db } from '../../server/db';
import { ensureSeed } from '../../server/seed';
import { createApp } from '../../server/api/app';
import { RuleMockProvider } from '../../server/llm/mock';
import { tempDir, removeDir } from '../helpers';

let db: Db, dir: string;
const fixed = () => new Date('2026-12-20T04:00:00Z');
const tomorrow = '2026-12-21';

beforeEach(() => {
  dir = tempDir();
  db = openDb(path.join(dir, 'manual.db'));
  ensureSeed(db, '2026-12-20', fixed());
});
afterEach(() => {
  db.close();
  removeDir(dir);
});

const makeApp = () => createApp({ db, provider: new RuleMockProvider(fixed), now: fixed });
async function newSession(app: ReturnType<typeof makeApp>) {
  const res = await app.request('/api/session');
  const cookie = res.headers.get('set-cookie')!.split(';')[0]!;
  const body = (await res.json()) as { user: { id: string; display_name: string } };
  return { cookie, user: body.user };
}
const post = (
  app: ReturnType<typeof makeApp>,
  url: string,
  cookie: string,
  body: unknown = {},
) =>
  app.request(url, {
    method: 'POST',
    headers: { Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
const get = (app: ReturnType<typeof makeApp>, url: string, cookie: string) =>
  app.request(url, { headers: { Cookie: cookie } });

const reservation = {
  room_id: 'r-b1-204',
  date: tomorrow,
  start: '16:00',
  end: '18:00',
  party_size: 4,
  purpose: '小组讨论',
  contact_phone: '13800138000',
  note: '需要一块白板擦',
};
const errand = {
  pickup: '图书馆',
  dropoff: 'A03 公寓',
  item: '一份材料',
  reward_yuan: 6,
  deadline: `${tomorrow}T17:30`,
  note: '到了放门卫处',
  contact_phone: '13900139000',
  pickup_code: '取件码 3-1-2',
  item_category: '文件资料',
  item_size: '较大',
  handoff: '放指定位置',
  fragile: true,
};

it('lets a person book a room directly, then cancel their own booking and release the slot', async () => {
  const app = makeApp();
  const a = await newSession(app);
  const b = await newSession(app);

  const created = await post(app, '/api/reservations', a.cookie, reservation);
  expect(created.status).toBe(201);
  const { reservation: booked } = (await created.json()) as { reservation: { reservation_id: string; status: string; contact_phone: string; note: string } };
  expect(booked.status).toBe('active');
  expect(booked.contact_phone).toBe('13800138000');
  expect(booked.note).toBe('需要一块白板擦');
  expect((await post(app, '/api/reservations', b.cookie, reservation)).status).toBe(409);

  // Another visitor cannot cancel a booking that isn't theirs.
  expect((await post(app, `/api/reservations/${booked.reservation_id}/cancel`, b.cookie)).status).toBe(404);
  const direct = await post(app, `/api/reservations/${booked.reservation_id}/cancel`, a.cookie);
  expect(direct.status).toBe(200);
  expect(((await direct.json()) as { reservation: { status: string } }).reservation.status).toBe('cancelled');

  const mine = await get(app, '/api/my/reservations', a.cookie);
  const mineBody = (await mine.json()) as { reservations: Array<{ reservation_id: string; status: string }> };
  expect(mineBody.reservations.find(r => r.reservation_id === booked.reservation_id)?.status).toBe('cancelled');

  // Cancelling releases the slots, so someone else can now book the same interval.
  expect((await post(app, '/api/reservations', b.cookie, reservation)).status).toBe(201);
});

it('supports the full manual errand loop: post, discover, accept, release, and cancel', async () => {
  const app = makeApp();
  const a = await newSession(app);
  const b = await newSession(app);
  const c = await newSession(app);

  // Seed supplies readable demo errands for the board.
  const seeded = (await (await get(app, '/api/errands', b.cookie)).json()) as { errands: unknown[] };
  expect(seeded.errands.length).toBeGreaterThanOrEqual(3);

  const created = await post(app, '/api/errands', a.cookie, errand);
  expect(created.status).toBe(201);
  const { errand: made } = (await created.json()) as { errand: { errand_id: string; status: string; owner_id: string; owner_name: string; contact_phone: string; pickup_code: string } };
  expect(made).toMatchObject({ status: 'open', owner_id: a.user.id });
  expect(made.owner_name).toBeTruthy();
  expect(made.contact_phone).toBe('13900139000');
  expect(made.pickup_code).toBe('取件码 3-1-2');

  const board = (await (await get(app, '/api/errands', b.cookie)).json()) as { errands: Array<{ errand_id: string; status: string; contact_phone: string | null; pickup_code: string | null; item_category: string; fragile: boolean }> };
  expect(board.errands.find(e => e.errand_id === made.errand_id)?.status).toBe('open');
  // 广场只给“接单前的关系人”看公开信息；手机号、取件码不能泄露给路人。
  expect(board.errands.find(e => e.errand_id === made.errand_id)).toMatchObject({ contact_phone: null, pickup_code: null, item_category: '文件资料', fragile: true });

  const own = await post(app, `/api/errands/${made.errand_id}/accept`, a.cookie);
  expect(own.status).toBe(409);
  expect(await own.json()).toMatchObject({ error: { code: 'cannot_accept_own' } });

  const accepted = await post(app, `/api/errands/${made.errand_id}/accept`, b.cookie);
  expect(accepted.status).toBe(200);
  expect(await accepted.json()).toMatchObject({ errand: { status: 'accepted', accepted_by: b.user.id, accepted_by_name: b.user.display_name } });
  const acceptedBody = (await (await get(app, '/api/errands', b.cookie)).json()) as { errands: Array<{ errand_id: string; contact_phone: string | null; pickup_code: string | null }> };
  expect(acceptedBody.errands.find(e => e.errand_id === made.errand_id)).toMatchObject({ contact_phone: '13900139000', pickup_code: '取件码 3-1-2' });

  const late = await post(app, `/api/errands/${made.errand_id}/accept`, c.cookie);
  expect(late.status).toBe(409);
  expect(await late.json()).toMatchObject({ error: { code: 'already_accepted' } });

  const bMine = (await (await get(app, '/api/my/errands', b.cookie)).json()) as { errands: Array<{ errand_id: string }> };
  expect(bMine.errands.some(e => e.errand_id === made.errand_id)).toBe(true);

  const released = await post(app, `/api/errands/${made.errand_id}/release`, b.cookie);
  expect(released.status).toBe(200);
  const releasedBody = (await released.json()) as { errand: { status: string; accepted_by: string | null; accepted_by_name: string | null; contact_phone: string | null } };
  expect(releasedBody).toMatchObject({ errand: { status: 'open', accepted_by: null, accepted_by_name: null } });
  expect(releasedBody.errand.contact_phone).toBeNull();

  const cancelled = await post(app, `/api/errands/${made.errand_id}/cancel`, a.cookie);
  expect(cancelled.status).toBe(200);
  expect(((await cancelled.json()) as { errand: { status: string } }).errand.status).toBe('cancelled');
  const after = (await (await get(app, '/api/errands', c.cookie)).json()) as { errands: Array<{ errand_id: string }> };
  expect(after.errands.some(e => e.errand_id === made.errand_id)).toBe(false);
});

it('validates manual input and refuses to accept an expired or cancelled errand', async () => {
  const app = makeApp();
  const a = await newSession(app);
  const b = await newSession(app);

  expect((await post(app, '/api/reservations', a.cookie, { ...reservation, start: '16:15' })).status).toBe(400);
  expect((await post(app, '/api/errands', a.cookie, { ...errand, reward_yuan: 0 })).status).toBe(400);
  expect((await post(app, '/api/errands', a.cookie, { ...errand, deadline: '2026-12-20T11:00' })).status).toBe(400);
  expect((await post(app, '/api/errands', a.cookie, { ...errand, contact_phone: undefined })).status).toBe(400);
  expect((await post(app, '/api/errands', a.cookie, { ...errand, contact_phone: '12345' })).status).toBe(400);

  const created = (await (await post(app, '/api/errands', a.cookie, errand)).json()) as { errand: { errand_id: string } };
  await post(app, `/api/errands/${created.errand.errand_id}/cancel`, a.cookie);
  const closed = await post(app, `/api/errands/${created.errand.errand_id}/accept`, b.cookie);
  expect(closed.status).toBe(409);
  expect(await closed.json()).toMatchObject({ error: { code: 'errand_closed' } });
});

it('keeps seeded errands idempotent when the seed runs again', () => {
  const before = db.get<{ n: number }>("SELECT COUNT(*) n FROM errands WHERE code LIKE 'ERR-SEED-%'")!.n;
  expect(before).toBeGreaterThanOrEqual(3);
  expect(ensureSeed(db, '2026-12-20', fixed())).toEqual({ ran: false, inserted: 0 });
  const after = db.get<{ n: number }>("SELECT COUNT(*) n FROM errands WHERE code LIKE 'ERR-SEED-%'")!.n;
  expect(after).toBe(before);
});
