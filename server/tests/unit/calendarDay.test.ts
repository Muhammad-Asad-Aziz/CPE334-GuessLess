import { describe, it, expect } from 'vitest';
import { calendarDay } from '../../src/domain/calendarDay';
import * as calendarDayModule from '../../src/domain/calendarDay';

describe('Asia/Bangkok Calendar Day (D-14, DD-13, SDS 4.5 & 11)', () => {
  it('stays on the same date just before 00:00 Bangkok (16:59:59.999Z)', () => {
    const justBeforeMidnightBkk = new Date('2026-11-06T16:59:59.999Z');
    expect(calendarDay(justBeforeMidnightBkk)).toBe('2026-11-06');
  });

  it('rolls over to the next date at exact 00:00 Bangkok (17:00:00.000Z)', () => {
    const midnightBkk = new Date('2026-11-06T17:00:00.000Z');
    expect(calendarDay(midnightBkk)).toBe('2026-11-07');
  });

  it('maps 07:00 Bangkok (00:00 UTC) to the Bangkok date', () => {
    const morningBkk = new Date('2026-11-07T00:00:00.000Z');
    expect(calendarDay(morningBkk)).toBe('2026-11-07');
  });

  it('handles year rollover at 17:00 UTC on Dec 31', () => {
    expect(calendarDay(new Date('2026-12-31T16:59:59.999Z'))).toBe('2026-12-31');
    expect(calendarDay(new Date('2026-12-31T17:00:00.000Z'))).toBe('2027-01-01');
  });

  it('handles leap day rollover in Asia/Bangkok', () => {
    expect(calendarDay(new Date('2024-02-28T17:00:00.000Z'))).toBe('2024-02-29');
    expect(calendarDay(new Date('2024-02-29T17:00:00.000Z'))).toBe('2024-03-01');
  });

  it('throws on an invalid Date', () => {
    expect(() => calendarDay(new Date('not-a-date'))).toThrow();
  });

  describe('TEST-F08-02 (Unit): Asia/Bangkok date-range validation & boundaries (AC-F08-02, FR-19, D-14)', () => {
    type ParseRangeResult =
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
          errors: Array<{ field: string; issue: string }>;
        };

    const mod = calendarDayModule as Record<string, unknown>;

    it('validates calendar days and accepts valid single, multi-day, open-ended, unfiltered, and leap-day ranges', () => {
      const isValidCalendarDay = mod.isValidCalendarDay as ((value: string) => boolean) | undefined;
      const parseBangkokDateRange = mod.parseBangkokDateRange as
        | ((input: { from?: string; to?: string }) => ParseRangeResult)
        | undefined;

      expect(typeof isValidCalendarDay).toBe('function');
      expect(typeof parseBangkokDateRange).toBe('function');

      expect(isValidCalendarDay!('2026-11-29')).toBe(true);
      expect(isValidCalendarDay!('2024-02-29')).toBe(true);
      expect(isValidCalendarDay!('2026-02-29')).toBe(false);
      expect(isValidCalendarDay!('2026-02-30')).toBe(false);
      expect(isValidCalendarDay!('2026-13-01')).toBe(false);
      expect(isValidCalendarDay!('not-a-date')).toBe(false);
      expect(isValidCalendarDay!('')).toBe(false);

      // Bangkok midnight boundary: 16:30Z -> 2026-11-28, 17:30Z -> 2026-11-29
      expect(calendarDay(new Date('2026-11-28T16:30:00.000Z'))).toBe('2026-11-28');
      expect(calendarDay(new Date('2026-11-28T17:30:00.000Z'))).toBe('2026-11-29');

      const singleDay = parseBangkokDateRange!({ from: '2026-11-29', to: '2026-11-29' });
      expect(singleDay).toEqual({
        ok: true,
        fromDay: '2026-11-29',
        toDay: '2026-11-29',
        fromDate: new Date('2026-11-29T00:00:00.000Z'),
        toDate: new Date('2026-11-29T00:00:00.000Z'),
        isDateFiltered: true,
      });

      const multiDay = parseBangkokDateRange!({ from: '2026-11-28', to: '2026-11-29' });
      expect(multiDay).toEqual({
        ok: true,
        fromDay: '2026-11-28',
        toDay: '2026-11-29',
        fromDate: new Date('2026-11-28T00:00:00.000Z'),
        toDate: new Date('2026-11-29T00:00:00.000Z'),
        isDateFiltered: true,
      });

      const fromOnly = parseBangkokDateRange!({ from: '2026-11-28' });
      expect(fromOnly).toEqual({
        ok: true,
        fromDay: '2026-11-28',
        toDay: null,
        fromDate: new Date('2026-11-28T00:00:00.000Z'),
        toDate: null,
        isDateFiltered: true,
      });

      const toOnly = parseBangkokDateRange!({ to: '2024-02-29' });
      expect(toOnly).toEqual({
        ok: true,
        fromDay: null,
        toDay: '2024-02-29',
        fromDate: null,
        toDate: new Date('2024-02-29T00:00:00.000Z'),
        isDateFiltered: true,
      });

      const unfiltered = parseBangkokDateRange!({});
      expect(unfiltered).toEqual({
        ok: true,
        fromDay: null,
        toDay: null,
        fromDate: null,
        toDate: null,
        isDateFiltered: false,
      });
    });

    it('rejects invalid calendar dates and inverted from > to ranges with field errors naming from/to', () => {
      const parseBangkokDateRange = mod.parseBangkokDateRange as
        | ((input: { from?: string; to?: string }) => ParseRangeResult)
        | undefined;

      expect(typeof parseBangkokDateRange).toBe('function');

      for (const badDate of ['2026-02-30', '2026-02-29', '2026-13-01', 'not-a-date', '']) {
        const badFrom = parseBangkokDateRange!({ from: badDate });
        expect(badFrom.ok).toBe(false);
        if (!badFrom.ok) {
          expect(badFrom.errors).toEqual(
            expect.arrayContaining([expect.objectContaining({ field: 'from' })])
          );
        }

        const badTo = parseBangkokDateRange!({ to: badDate });
        expect(badTo.ok).toBe(false);
        if (!badTo.ok) {
          expect(badTo.errors).toEqual(
            expect.arrayContaining([expect.objectContaining({ field: 'to' })])
          );
        }
      }

      const inverted = parseBangkokDateRange!({ from: '2026-11-30', to: '2026-11-28' });
      expect(inverted.ok).toBe(false);
      if (!inverted.ok) {
        expect(inverted.errors).toEqual(
          expect.arrayContaining([expect.objectContaining({ field: 'from' })])
        );
      }
    });
  });
});
