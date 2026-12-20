import type { Db } from '../db';
import { fmtHHMM, nowMinutes, todayStr } from '../clock';
import { TIME_STEP_MIN } from '../../shared/constants';
import type { AvailabilityBlock, AvailabilityBlockState, AvailabilityRoom, AvailabilityView } from '../../shared/api';

interface RoomRow extends Record<string, unknown> {
  id: string;
  name: string;
  kind: string;
  capacity: number;
  amenities: string;
  location: string;
  open_min: number;
  close_min: number;
}

function stateForSlot(busyIntervals: Array<{ start_min: number; end_min: number }>, slot: number): AvailabilityBlockState | null {
  return busyIntervals.some((reservation) => reservation.start_min < slot + TIME_STEP_MIN && reservation.end_min > slot) ? 'busy' : null;
}

/**
 * Read-only availability for the seven-day booking horizon.
 * No room notes or user data leave this function; every block only carries a state.
 */
export function availabilityView(db: Db, date: string, now: Date = new Date()): AvailabilityView {
  const today = todayStr(now);
  const currentMinutes = nowMinutes(now);
  const rooms = db.all<RoomRow>('SELECT * FROM rooms ORDER BY id');

  const roomViews: AvailabilityRoom[] = rooms.map((room) => {
    const reservations = db.all<{ start_min: number; end_min: number }>(
      "SELECT start_min, end_min FROM reservations WHERE room_id = ? AND date = ? AND status = 'active' ORDER BY start_min",
      room.id,
      date,
    );
    const blocks: AvailabilityBlock[] = [];
    let blockStart = room.open_min;
    let state = stateForSlot(reservations, room.open_min) ?? (date === today && room.open_min < currentMinutes ? 'past' : 'free');

    for (let slot = room.open_min + TIME_STEP_MIN; slot < room.close_min; slot += TIME_STEP_MIN) {
      const next = stateForSlot(reservations, slot) ?? (date === today && slot < currentMinutes ? 'past' : 'free');
      if (next !== state) {
        blocks.push({ start: fmtHHMM(blockStart), end: fmtHHMM(slot), state });
        blockStart = slot;
        state = next;
      }
    }
    blocks.push({ start: fmtHHMM(blockStart), end: fmtHHMM(room.close_min), state });

    return {
      id: room.id,
      name: room.name,
      kind: room.kind,
      capacity: room.capacity,
      amenities: JSON.parse(room.amenities) as string[],
      location: room.location,
      blocks,
    };
  });

  return {
    date,
    today,
    open: fmtHHMM(rooms[0]?.open_min ?? 480),
    close: fmtHHMM(rooms[0]?.close_min ?? 1320),
    source: 'synthetic',
    rooms: roomViews,
  };
}
