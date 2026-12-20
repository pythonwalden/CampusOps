function utcMs(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y!, m! - 1, d!);
}

export function addDaysIso(date: string, days: number): string {
  return new Date(utcMs(date) + days * 86_400_000).toISOString().slice(0, 10);
}

export function shanghaiHour(iso: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Shanghai',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(iso));
  return Number(parts.find((part) => part.type === 'hour')!.value);
}

export function initialBoardDate(today: string, nowIso: string): string {
  return shanghaiHour(nowIso) >= 20 ? addDaysIso(today, 1) : today;
}

export function dateTabLabel(date: string, today: string): string {
  const days = Math.round((utcMs(date) - utcMs(today)) / 86_400_000);
  if (days === 0) return '今天';
  if (days === 1) return '明天';
  if (days === 2) return '后天';
  const [, month, day] = date.split('-').map(Number);
  return `${month}月${day}日`;
}
