import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import path from 'node:path';
import { createApp } from '../../server/api/app';
import { openDb, type Db } from '../../server/db';
import { ensureSeed } from '../../server/seed';
import { reserveRoom } from '../../server/domain/reservations';
import { RuleMockProvider } from '../../server/llm/mock';
import type { AvailabilityView } from '../../shared/api';
import { removeDir, tempDir } from '../helpers';

const NOW = new Date('2026-12-20T04:00:00Z');
let db: Db;
let dir: string;

beforeEach(() => {
  dir = tempDir();
  db = openDb(path.join(dir, 'availability.db'));
  ensureSeed(db, '2026-12-20', NOW);
});

afterEach(() => {
  db.close();
  removeDir(dir);
});

function makeApp() {
  return createApp({ db, now: () => NOW, provider: new RuleMockProvider(() => NOW) });
}

function stateAt(room: AvailabilityView['rooms'][number], hhmm: string): AvailabilityView['rooms'][number]['blocks'][number]['state'] {
  const block = room.blocks.find((b) => b.start <= hhmm && hhmm < b.end);
  expect(block, `${room.id} has a block covering ${hhmm}`).toBeDefined();
  return block!.state;
}

describe('GET /api/availability', () => {
  it('returns four rooms with merged 30 minute blocks for tomorrow', async () => {
    const response = await makeApp().request('/api/availability?date=2026-12-21');
    expect(response.status).toBe(200);
    const body = await response.json() as AvailabilityView;

    expect(body.date).toBe('2026-12-21');
    expect(body.today).toBe('2026-12-20');
    expect(body.open).toBe('08:00');
    expect(body.close).toBe('22:00');
    expect(body.source).toBe('synthetic');
    expect(body.rooms.map((room) => room.id)).toEqual(['r-b1-201', 'r-b1-204', 'r-t305', 'r-w1']);

    for (const room of body.rooms) {
      expect(room).not.toHaveProperty('note');
      expect(room.blocks[0]!.start).toBe('08:00');
      expect(room.blocks.at(-1)!.end).toBe('22:00');
      for (let i = 1; i < room.blocks.length; i += 1) {
        expect(room.blocks[i]!.start).toBe(room.blocks[i - 1]!.end);
        expect(room.blocks[i]!.state).not.toBe(room.blocks[i - 1]!.state);
      }
    }

    const b1 = body.rooms.find((room) => room.id === 'r-b1-204')!;
    const b201 = body.rooms.find((room) => room.id === 'r-b1-201')!;
    const w1 = body.rooms.find((room) => room.id === 'r-w1')!;
    expect(stateAt(b1, '15:00')).toBe('busy');
    expect(stateAt(b1, '16:00')).toBe('free');
    expect(stateAt(b1, '17:30')).toBe('free');
    expect(stateAt(b201, '16:00')).toBe('busy');
    expect(stateAt(w1, '16:00')).toBe('free');
  });

  it('marks elapsed slots as past for today', async () => {
    const response = await makeApp().request('/api/availability');
    expect(response.status).toBe(200);
    const body = await response.json() as AvailabilityView;

    expect(body.date).toBe('2026-12-20');
    expect(body.today).toBe('2026-12-20');
    expect(body.rooms).toHaveLength(4);
    for (const room of body.rooms) {
      for (const block of room.blocks) {
        if (block.end <= '12:00:00') expect(block.state).not.toBe('free');
      }
    }
    expect(body.rooms.some((room) => room.blocks.some((block) => block.state === 'past'))).toBe(true);
    expect(stateAt(body.rooms[0]!, '08:00')).toBe('past');
  });

  it('reflects an active reservation immediately', async () => {
    reserveRoom(
      { db, userId: 'u-seed-01', now: NOW },
      { room_id: 'r-b1-204', date: '2026-12-21', start: '16:00', end: '17:00', party_size: 4, purpose: '测试' },
    );

    const response = await makeApp().request('/api/availability?date=2026-12-21');
    expect(response.status).toBe(200);
    const body = await response.json() as AvailabilityView;
    const b1 = body.rooms.find((room) => room.id === 'r-b1-204')!;
    expect(stateAt(b1, '16:00')).toBe('busy');
    expect(stateAt(b1, '17:00')).toBe('free');
  });

  it('rejects malformed or out of horizon dates with 422', async () => {
    const app = makeApp();
    for (const date of ['2026-13-40', '2026-12-27', 'abc']) {
      const response = await app.request(`/api/availability?date=${date}`);
      expect(response.status).toBe(422);
      const body = await response.json() as { error: { code: string; message: string } };
      expect(body.error.code).toBe('invalid_date');
      expect(body.error.message).toMatch(/日期/);
    }
  });
});
