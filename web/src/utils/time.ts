const TIME_ZONE = 'Asia/Shanghai';
const BEIJING_OFFSET = '+08:00';

export type BeijingDatePreset = 'any' | '3d' | '7d' | '30d' | '6m' | '1y';

function getDate(value?: string | null): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function parts(value: Date): Record<string, string> {
  return Object.fromEntries(
    new Intl.DateTimeFormat('zh-CN', {
      timeZone: TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(value).map((part) => [part.type, part.value]),
  );
}

function formatUtcCalendarDate(value: Date): string {
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${value.getUTCFullYear()}-${pad(value.getUTCMonth() + 1)}-${pad(value.getUTCDate())}`;
}

function beijingCalendarDate(value: Date): Date {
  const valueParts = parts(value);
  return new Date(Date.UTC(
    Number(valueParts.year),
    Number(valueParts.month) - 1,
    Number(valueParts.day),
  ));
}

export function computeBeijingPresetRange(
  preset: BeijingDatePreset,
  now: Date = new Date(),
): { start: string; end: string } | undefined {
  if (preset === 'any') return undefined;

  const endDate = beijingCalendarDate(now);
  const startDate = new Date(endDate);
  if (preset === '3d') startDate.setUTCDate(startDate.getUTCDate() - 2);
  else if (preset === '7d') startDate.setUTCDate(startDate.getUTCDate() - 6);
  else if (preset === '30d') startDate.setUTCDate(startDate.getUTCDate() - 29);
  else if (preset === '6m') startDate.setUTCMonth(startDate.getUTCMonth() - 6);
  else if (preset === '1y') startDate.setUTCFullYear(startDate.getUTCFullYear() - 1);

  return {
    start: `${formatUtcCalendarDate(startDate)}T00:00:00${BEIJING_OFFSET}`,
    end: `${formatUtcCalendarDate(endDate)}T23:59:59.999${BEIJING_OFFSET}`,
  };
}

export function differenceInBeijingCalendarDays(
  value: Date,
  now: Date = new Date(),
): number {
  return Math.floor(
    (beijingCalendarDate(now).getTime() - beijingCalendarDate(value).getTime()) / 86_400_000,
  );
}

export function formatTimeLabel(value?: string | null): string {
  const date = getDate(value);
  if (!date) return '';
  const dateParts = parts(date);
  return `${dateParts.year}-${dateParts.month}-${dateParts.day} ${dateParts.hour}:${dateParts.minute}:${dateParts.second}`;
}

export function formatUpdatedDateLabel(value?: string | null): string {
  const date = getDate(value);
  if (!date) return '';

  const diffMs = Date.now() - date.getTime();
  const diffMinutes = Math.floor(diffMs / (1000 * 60));
  if (diffMinutes < 3) return '刚刚更新';
  if (diffMinutes < 60) return `${diffMinutes}分钟前更新`;

  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours}小时前更新`;

  const target = parts(date);
  return `${Number(target.month)}月${Number(target.day)}日更新`;
}
