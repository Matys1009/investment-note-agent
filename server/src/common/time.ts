function pad(value: number): string {
  return value.toString().padStart(2, '0');
}

export const BEIJING_OFFSET_MINUTES = 8 * 60;

function formatOffset(offsetMinutes: number): string {
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const abs = Math.abs(offsetMinutes);
  return `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

function formatBeijingParts(date: Date): string {
  const shifted = new Date(date.getTime() + BEIJING_OFFSET_MINUTES * 60 * 1000);
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}T${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}:${pad(shifted.getUTCSeconds())}${formatOffset(BEIJING_OFFSET_MINUTES)}`;
}

function parseBeijingParts(input: string): Date | null {
  const trimmed = input.trim();
  const chineseMatch = trimmed.match(/^(\d{4})年(\d{1,2})月(\d{1,2})日(?:\s+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/);
  if (chineseMatch) {
    return buildBeijingDate(chineseMatch);
  }

  const localMatch = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/);
  if (localMatch) {
    return buildBeijingDate(localMatch);
  }

  return null;
}

function buildBeijingDate(match: RegExpMatchArray): Date | null {
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4] ?? 0);
  const minute = Number(match[5] ?? 0);
  const second = Number(match[6] ?? 0);

  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59
  ) {
    return null;
  }

  const utcMsGuess = Date.UTC(year, month - 1, day, hour, minute, second);
  return new Date(utcMsGuess - BEIJING_OFFSET_MINUTES * 60 * 1000);
}

export function parseDateInput(input: Date | string | number): Date | null {
  if (input instanceof Date) {
    return Number.isNaN(input.getTime()) ? null : input;
  }

  if (typeof input === 'number') {
    const date = new Date(input);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  const beijingDate = parseBeijingParts(input);
  if (beijingDate) return beijingDate;

  const parsed = new Date(input);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function toLocalIsoString(input: Date | string | number): string {
  const date = parseDateInput(input);
  if (!date) {
    throw new Error(`Invalid date input: ${String(input)}`);
  }

  return formatBeijingParts(date);
}

export function nowLocalIsoString(): string {
  return toLocalIsoString(new Date());
}

export function normalizeLocalDateTime(input?: string | null): string | null {
  if (input == null || input.trim() === '') return null;

  const date = parseDateInput(input);
  return date ? formatBeijingParts(date) : input;
}

export function formatBeijingDateTime(date: Date): string {
  const shifted = new Date(date.getTime() + BEIJING_OFFSET_MINUTES * 60 * 1000);
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())} ${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}:${pad(shifted.getUTCSeconds())}`;
}

export function parseBeijingDateTime(input: Date | string | number): Date | null {
  return parseDateInput(input);
}
