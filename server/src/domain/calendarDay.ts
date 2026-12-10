const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;
const CALENDAR_DAY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export interface DateRangeValidationError {
  field: 'from' | 'to';
  issue: string;
}

export type ParseBangkokDateRangeResult =
  | {
      ok: true;
      fromDay: string | null;
      toDay: string | null;
      fromDate: Date | null;
      toDate: Date | null;
      isDateFiltered: boolean;
    }
  | {
      ok: false;
      errors: DateRangeValidationError[];
    };

/**
 * Converts a UTC instant to an Asia/Bangkok (UTC+7, fixed offset) YYYY-MM-DD calendar day.
 */
export function calendarDay(instant: Date): string {
  const timeMs = instant.getTime();
  if (Number.isNaN(timeMs)) {
    throw new Error('Invalid date instant');
  }
  return new Date(timeMs + BANGKOK_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * Checks whether a string is a strictly valid YYYY-MM-DD calendar date.
 */
export function isValidCalendarDay(value: string): boolean {
  if (!CALENDAR_DAY_REGEX.test(value)) {
    return false;
  }
  const [yearStr, monthStr, dayStr] = value.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

/**
 * Converts a validated YYYY-MM-DD calendar day string into a UTC midnight Date matching @db.Date.
 */
export function calendarDayToUtcDate(day: string): Date {
  if (!isValidCalendarDay(day)) {
    throw new Error(`Invalid calendar day: ${day}`);
  }
  return new Date(`${day}T00:00:00.000Z`);
}

/**
 * Validates optional inclusive Asia/Bangkok from/to calendar day query bounds.
 */
export function parseBangkokDateRange(input: {
  from?: string;
  to?: string;
}): ParseBangkokDateRangeResult {
  const errors: DateRangeValidationError[] = [];

  if (input.from !== undefined && !isValidCalendarDay(input.from)) {
    errors.push({
      field: 'from',
      issue: 'must be a valid YYYY-MM-DD calendar date',
    });
  }

  if (input.to !== undefined && !isValidCalendarDay(input.to)) {
    errors.push({
      field: 'to',
      issue: 'must be a valid YYYY-MM-DD calendar date',
    });
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  if (input.from !== undefined && input.to !== undefined && input.from > input.to) {
    return {
      ok: false,
      errors: [{ field: 'from', issue: 'must be on or before to' }],
    };
  }

  const fromDay = input.from ?? null;
  const toDay = input.to ?? null;

  return {
    ok: true,
    fromDay,
    toDay,
    fromDate: fromDay !== null ? calendarDayToUtcDate(fromDay) : null,
    toDate: toDay !== null ? calendarDayToUtcDate(toDay) : null,
    isDateFiltered: fromDay !== null || toDay !== null,
  };
}

/**
 * Formats a UTC instant as an Asia/Bangkok (+07:00) ISO-8601 timestamp string.
 */
export function formatBangkokIso(instant: Date): string {
  const timeMs = instant.getTime();
  if (Number.isNaN(timeMs)) {
    throw new Error('Invalid date instant');
  }
  return `${new Date(timeMs + BANGKOK_OFFSET_MS).toISOString().slice(0, 19)}+07:00`;
}
