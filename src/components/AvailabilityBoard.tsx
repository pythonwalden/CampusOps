import type { ReactElement } from 'react';
import type { AvailabilityBlock, AvailabilityRoom, AvailabilityView } from '../../shared/api';
import { AMENITY_LABELS, type Amenity } from '../../shared/constants';
import { addDaysIso, dateTabLabel } from '../lib/dates';
import { Icon, type IconName } from './Icons';

export interface AvailabilityBoardProps {
  view: AvailabilityView | null;
  selectedDate: string;
  today: string;
  loading: boolean;
  error: string;
  onSelectDate: (date: string) => void;
  onRetry: () => void;
  onPick: (room: AvailabilityRoom, block: AvailabilityBlock) => void;
}

const AMENITY_ICONS: Record<Amenity, IconName> = {
  outlets: 'plug',
  whiteboard: 'board',
  screen: 'screen',
  projector: 'projector',
};

function toMinutes(hhmm: string): number {
  const [hours, minutes] = hhmm.split(':').map(Number);
  return hours! * 60 + minutes!;
}

function weekdayLabel(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  const labels = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  return labels[new Date(Date.UTC(year!, month! - 1, day!)).getUTCDay()]!;
}

function shortDate(date: string): string {
  const [, month, day] = date.split('-').map(Number);
  return `${month}/${day}`;
}

export function AvailabilityBoard({
  view,
  selectedDate,
  today,
  loading,
  error,
  onSelectDate,
  onRetry,
  onPick,
}: AvailabilityBoardProps): ReactElement {
  const dates = today ? Array.from({ length: 7 }, (_, i) => addDaysIso(today, i)) : [];
  const timeMarks = ['08:00', '10:00', '12:00', '14:00', '16:00', '18:00', '20:00', '22:00'];

  return (
    <section
      className="availability-board"
      data-date={view?.date ?? selectedDate}
      aria-live="polite"
      aria-labelledby="availability-heading"
    >
      <div className="board-head">
        <div className="board-title">
          <span className="board-title__icon"><Icon name="calendar" size={19} /></span>
          <div>
            <h2 id="availability-heading">场地空档</h2>
            <p>每天 08:00–22:00 · 30 分钟一档</p>
          </div>
        </div>
        <span className="board-badge"><i />演示数据</span>
      </div>

      {dates.length > 0 && (
        <div className="date-tabs" role="group" aria-label="选择查看日期">
          {dates.map((date) => (
            <button
              type="button"
              key={date}
              className={`date-tab${selectedDate === date ? ' is-active' : ''}`}
              data-date={date}
              aria-pressed={selectedDate === date}
              onClick={() => onSelectDate(date)}
            >
              <span>{dateTabLabel(date, today)}</span>
              <small>{date === today ? shortDate(date) : weekdayLabel(date)}</small>
            </button>
          ))}
        </div>
      )}

      <div className="availability-legend" aria-label="状态说明">
        <span><i className="legend-dot legend-dot--free" />可约</span>
        <span><i className="legend-dot legend-dot--busy" />已占用</span>
        <span><i className="legend-dot legend-dot--past" />已过去</span>
      </div>

      {loading ? (
        <div className="room-rows room-rows--skeleton" aria-label="正在读取场地余量">
          {[0, 1, 2, 3].map((item) => (
            <div className="room-row room-row--skeleton" key={item} aria-hidden="true">
              <div className="room-info"><i /><i /></div>
              <div className="room-track"><i /><i /><i /></div>
            </div>
          ))}
        </div>
      ) : error ? (
        <div className="board-message" role="status">
          <Icon name="refresh" size={19} />
          <div><b>余量暂时读不到</b><span>你仍然可以直接提交需求。</span></div>
          <button type="button" onClick={onRetry}>重新加载</button>
        </div>
      ) : view ? (
        <>
          <div className="room-rows">
            {view.rooms.map((room) => (
              <div className="room-row" data-room-id={room.id} key={room.id}>
                <div className="room-info">
                  <div className="room-info__top">
                    <h3>{room.name}</h3>
                    <span className="room-kind">{room.kind}</span>
                  </div>
                  <div className="room-meta">
                    <span><Icon name="pin" size={13} />{room.location}</span>
                    <span><Icon name="users" size={13} />{room.capacity} 人</span>
                  </div>
                  <div className="room-amenities">
                    {room.amenities.slice(0, 4).map((amenity) => (
                      <span className="amenity" key={amenity}>
                        <Icon name={AMENITY_ICONS[amenity as Amenity] ?? 'board'} size={12} />
                        {AMENITY_LABELS[amenity as Amenity] ?? amenity}
                      </span>
                    ))}
                  </div>
                </div>
                <div className="room-track" role="group" aria-label={`${room.name} 可预约时段`}>
                  {room.blocks.map((block) => {
                    const duration = toMinutes(block.end) - toMinutes(block.start);
                    const label = `${block.start} 至 ${block.end}`;
                    const style = { flexGrow: duration / 60 };
                    const common = {
                      'data-room': room.id,
                      'data-start': block.start,
                      'data-end': block.end,
                      'data-state': block.state,
                      style,
                    };
                    if (block.state === 'free') {
                      return (
                        <button
                          type="button"
                          key={`${block.start}-${block.end}`}
                          className="avail-block avail-block--free"
                          aria-label={`选择 ${view.date} ${room.name} ${block.start} 至 ${block.end}`}
                          title={`可约 ${label}`}
                          onClick={() => onPick(room, block)}
                          {...common}
                        >
                          {duration >= 60 && <span>{block.start}</span>}
                        </button>
                      );
                    }
                    return (
                      <span
                        key={`${block.start}-${block.end}`}
                        className={`avail-block avail-block--${block.state}`}
                        aria-label={`${room.name} ${label} ${block.state === 'busy' ? '已占用' : '已过去'}`}
                        title={block.state === 'busy' ? `已占用 ${label}` : `已过去 ${label}`}
                        {...common}
                      />
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
          <div className="time-scale" aria-hidden="true">
            <span className="time-scale__label">时段</span>
            <div className="time-scale__marks">
              {timeMarks.map((mark) => <span key={mark}>{mark}</span>)}
            </div>
          </div>
        </>
      ) : (
        <div className="board-message"><div><b>暂无可展示的场地</b></div></div>
      )}
    </section>
  );
}
