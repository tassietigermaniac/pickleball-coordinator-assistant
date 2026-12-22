const SQLITE_UTC_DATE_TIME =
  /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(\.\d+)?$/;

export function parseServerDate(value: string | number | Date | null | undefined): Date {
  if (value instanceof Date) return value;
  if (typeof value === 'number') return new Date(value);
  if (!value) return new Date(NaN);

  const trimmed = value.trim();
  const sqliteUtc = trimmed.match(SQLITE_UTC_DATE_TIME);
  if (sqliteUtc && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(trimmed)) {
    return new Date(`${sqliteUtc[1]}T${sqliteUtc[2]}${sqliteUtc[3] ?? ''}Z`);
  }

  return new Date(trimmed);
}

export function formatServerDate(
  value: string | number | Date | null | undefined,
  options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' },
  fallback = 'recently',
): string {
  const date = parseServerDate(value);
  if (Number.isNaN(date.getTime())) return fallback;
  return date.toLocaleDateString(undefined, options);
}

export function formatServerTime(
  value: string | number | Date | null | undefined,
  options: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit' },
  fallback = '',
): string {
  const date = parseServerDate(value);
  if (Number.isNaN(date.getTime())) return fallback;
  return date.toLocaleTimeString(undefined, options);
}

export function formatServerDateTime(
  value: string | number | Date | null | undefined,
  dateOptions: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' },
  timeOptions: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit' },
  fallback = 'recently',
): string {
  const date = parseServerDate(value);
  if (Number.isNaN(date.getTime())) return fallback;
  return `${date.toLocaleDateString(undefined, dateOptions)} ${date.toLocaleTimeString(undefined, timeOptions)}`;
}
