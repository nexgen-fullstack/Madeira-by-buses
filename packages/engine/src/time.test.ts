import { describe, expect, it } from 'vitest';
import {
  addDays,
  easterSunday,
  formatClock,
  gtfsDateToIso,
  isIsoDate,
  madeiraHolidays,
  madeiraInstant,
  madeiraNow,
  parseGtfsTime,
  serviceSeconds,
  weekday,
} from './time.ts';

describe('time', () => {
  it('parses GTFS times past midnight', () => {
    expect(parseGtfsTime('07:05:30')).toBe(7 * 3600 + 5 * 60 + 30);
    expect(parseGtfsTime('25:10:00')).toBe(25 * 3600 + 600);
    expect(() => parseGtfsTime('soon')).toThrow();
  });

  it('formats clock times and wraps at midnight', () => {
    expect(formatClock(8 * 3600 + 5 * 60)).toBe('08:05');
    expect(formatClock(24 * 3600 + 30 * 60)).toBe('00:30');
    expect(formatClock(-30 * 60)).toBe('23:30');
  });

  it('does calendar arithmetic', () => {
    expect(gtfsDateToIso('20260701')).toBe('2026-07-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(weekday('2026-10-02')).toBe(4); // Friday
  });

  it('tells a real calendar date from anything else', () => {
    expect(isIsoDate('2026-11-16')).toBe(true);
    expect(isIsoDate('2028-02-29')).toBe(true);
    for (const bad of ['2026-02-30', '2026-13-01', '26-11-16', 'abc', '', null, undefined]) {
      expect(isIsoDate(bad), String(bad)).toBe(false);
    }
  });

  it("keeps a service day's clock running past its midnight", () => {
    const at = (iso: string) => madeiraNow(new Date(iso));
    // The same day: the time of day.
    expect(serviceSeconds('2026-12-30', at('2026-12-30T23:50:00Z'))).toBe(23 * 3600 + 50 * 60);
    // Ten past midnight is 24:10 of the day before, not ten past nothing.
    expect(serviceSeconds('2026-12-30', at('2026-12-31T00:10:00Z'))).toBe(24 * 3600 + 10 * 60);
    // A trip planned for tomorrow has not begun: before its day, negative.
    expect(serviceSeconds('2026-12-31', at('2026-12-30T15:00:00Z'))).toBe(-9 * 3600);
    // Across the change to summer time the days still count as days.
    expect(serviceSeconds('2026-03-28', at('2026-03-29T00:30:00Z'))).toBe(24 * 3600 + 30 * 60);
  });

  it('finds the moment Madeira shows a time of a day', () => {
    // Winter (UTC+0) and summer (UTC+1).
    expect(madeiraInstant('2026-12-30', 7 * 3600 + 25 * 60).toISOString()).toBe(
      '2026-12-30T07:25:00.000Z',
    );
    expect(madeiraInstant('2026-07-01', 7 * 3600 + 25 * 60).toISOString()).toBe(
      '2026-07-01T06:25:00.000Z',
    );
    // Past midnight of a service day, into the next calendar day.
    expect(madeiraInstant('2026-07-01', 24 * 3600 + 600).toISOString()).toBe(
      '2026-07-01T23:10:00.000Z',
    );
    // The morning after the clocks went forward (29 March 2026, 01:00 → 02:00).
    expect(madeiraInstant('2026-03-29', 8 * 3600).toISOString()).toBe('2026-03-29T07:00:00.000Z');
    // And back to its own clock: what it shows then is the time asked.
    const when = madeiraInstant('2026-10-25', 9 * 3600);
    expect(madeiraNow(when)).toEqual({ date: '2026-10-25', time: 9 * 3600 });
  });

  it('knows Madeira time regardless of the device zone', () => {
    // Summer time (WEST, UTC+1).
    expect(madeiraNow(new Date('2026-07-01T12:00:00Z'))).toEqual({
      date: '2026-07-01',
      time: 13 * 3600,
    });
    // Winter time (WET, UTC+0), just before midnight.
    expect(madeiraNow(new Date('2026-12-31T23:59:00Z'))).toEqual({
      date: '2026-12-31',
      time: 86_340,
    });
  });

  it('computes Easter and the regional holidays', () => {
    expect(easterSunday(2026)).toBe('2026-04-05');
    expect(easterSunday(2027)).toBe('2027-03-28');
    const dates = madeiraHolidays(2026).map((h) => h.date);
    expect(dates).toContain('2026-07-01'); // Dia da Região
    expect(dates).toContain('2026-12-26'); // Primeira Oitava
    expect(dates).toContain('2026-04-03'); // Good Friday
    expect(dates).toContain('2026-06-04'); // Corpus Christi
  });
});
