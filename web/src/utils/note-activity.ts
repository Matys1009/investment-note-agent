import type { NoteActivityResponse } from '../api/notes';

export interface ActivityHeatmapCell {
  key: string;
  date: string;
  count: number;
  isToday?: boolean;
}

export interface ActivityHeatmapMonthLabel {
  key: string;
  label: string;
  position: number;
}

export interface ActivityHeatmapData {
  cells: ActivityHeatmapCell[];
  monthLabels: ActivityHeatmapMonthLabel[];
}

const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;
export const ACTIVITY_HEATMAP_ROWS = 7;
export const ACTIVITY_HEATMAP_COLUMNS = 16;

export function padDatePart(value: number): string {
  return String(value).padStart(2, '0');
}

export function activityDateKey(date: Date): string {
  return `${date.getUTCFullYear()}-${padDatePart(date.getUTCMonth() + 1)}-${padDatePart(date.getUTCDate())}`;
}

export function beijingToday(): Date {
  const dateParts = Object.fromEntries(
    new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date()).map((part) => [part.type, part.value]),
  );
  return new Date(Date.UTC(
    Number(dateParts.year),
    Number(dateParts.month) - 1,
    Number(dateParts.day),
  ));
}

export function normalizedActivityDays(
  days: NoteActivityResponse['days'] | undefined,
): NoteActivityResponse['days'] {
  if (!Array.isArray(days)) return [];
  return days
    .filter((day) => DATE_KEY_PATTERN.test(day.date) && Number.isFinite(day.count) && day.count > 0)
    .map((day) => ({ date: day.date, count: Math.floor(day.count) }));
}

export function currentActivityStreak(
  days: NoteActivityResponse['days'],
  today: Date,
): number | null {
  const activeDates = [...new Set(days.map((day) => day.date))].sort().reverse();
  if (activeDates.length === 0) return null;

  const todayTime = today.getTime();
  const latestTime = new Date(`${activeDates[0]}T00:00:00Z`).getTime();
  const latestGap = Math.round((todayTime - latestTime) / DAY_MS);
  if (latestGap !== 0) return null;

  let streak = 1;
  let previousTime = latestTime;
  for (const activeDate of activeDates.slice(1)) {
    const activeTime = new Date(`${activeDate}T00:00:00Z`).getTime();
    if (previousTime - activeTime !== DAY_MS) break;
    streak += 1;
    previousTime = activeTime;
  }
  return streak >= 2 ? streak : null;
}

export function activityLevel(count: number): number {
  if (count <= 0) return 0;
  if (count <= 2) return 1;
  if (count <= 5) return 2;
  if (count <= 9) return 3;
  return 4;
}

export function buildActivityHeatmap(
  days: NoteActivityResponse['days'],
  today: Date,
): ActivityHeatmapData {
  const counts = new Map(days.map((day) => [day.date, day.count]));
  const weekdayOffset = (today.getUTCDay() + 6) % ACTIVITY_HEATMAP_ROWS;
  const currentWeekStart = new Date(today.getTime() - weekdayOffset * DAY_MS);
  const rangeStart = new Date(
    currentWeekStart.getTime()
      - (ACTIVITY_HEATMAP_COLUMNS - 1) * ACTIVITY_HEATMAP_ROWS * DAY_MS,
  );
  const monthRanges = new Map<string, { label: string; firstColumn: number; lastColumn: number }>();

  const cells = Array.from(
    { length: ACTIVITY_HEATMAP_ROWS * ACTIVITY_HEATMAP_COLUMNS },
    (_, index) => {
      const cellDate = new Date(rangeStart.getTime() + index * DAY_MS);
      const date = activityDateKey(cellDate);
      const monthKey = `${cellDate.getUTCFullYear()}-${padDatePart(cellDate.getUTCMonth() + 1)}`;
      const column = Math.floor(index / ACTIVITY_HEATMAP_ROWS);
      const monthRange = monthRanges.get(monthKey);

      if (monthRange) {
        monthRange.lastColumn = column;
      } else {
        monthRanges.set(monthKey, {
          label: `${cellDate.getUTCMonth() + 1}月`,
          firstColumn: column,
          lastColumn: column,
        });
      }

      return {
        key: date,
        date,
        count: counts.get(date) ?? 0,
        isToday: date === activityDateKey(today),
      };
    },
  );

  const monthLabels = [...monthRanges.entries()].map(([key, monthRange]) => ({
    key,
    label: monthRange.label,
    position: (
      (monthRange.firstColumn + monthRange.lastColumn + 1)
      / 2
      / ACTIVITY_HEATMAP_COLUMNS
    ) * 100,
  }));

  return { cells, monthLabels };
}
