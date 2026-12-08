import { describe, expect, it } from 'vitest';
import { formatInZone, isValidTimeZone, localTimeToUtc, zoneOffsetMinutes } from './time.js';

describe('scheduling time zones (P12-QA-04)', () => {
  it('converts wall-clock time in odd offsets', () => {
    const r = localTimeToUtc('2026-12-10T09:00', 'Asia/Kathmandu');
    expect(r).toEqual({ ok: true, utc: new Date('2026-12-10T03:15:00Z'), ambiguous: false });
    expect(zoneOffsetMinutes(new Date('2026-12-10T03:15:00Z'), 'Asia/Kathmandu')).toBe(345);
    expect(localTimeToUtc('2026-06-01T12:00', 'UTC')).toMatchObject({
      utc: new Date('2026-06-01T12:00:00Z'),
    });
    expect(localTimeToUtc('2026-12-10T09:00', 'America/St_Johns')).toMatchObject({
      utc: new Date('2026-12-10T12:30:00Z'),
    });
    expect(formatInZone(new Date('2026-12-10T03:15:00Z'), 'Asia/Kathmandu')).toBe(
      '2026-12-10 09:00 (Asia/Kathmandu, UTC+05:45)',
    );
  });
  it('rejects times skipped by daylight saving and picks the earlier of repeated ones', () => {
    // US spring forward 2027-03-14: 02:00 → 03:00.
    expect(localTimeToUtc('2027-03-14T02:30', 'America/New_York')).toEqual({
      ok: false,
      reason: 'NONEXISTENT',
    });
    expect(localTimeToUtc('2027-03-14T03:30', 'America/New_York')).toMatchObject({
      utc: new Date('2027-03-14T07:30:00Z'),
    });
    // US fall back 2027-11-07: 01:30 happens twice; the first (EDT) is used.
    expect(localTimeToUtc('2027-11-07T01:30', 'America/New_York')).toEqual({
      ok: true,
      utc: new Date('2027-11-07T05:30:00Z'),
      ambiguous: true,
    });
    // Europe spring forward 2027-03-28 01:00 UTC.
    expect(localTimeToUtc('2027-03-28T02:15', 'Europe/London')).toMatchObject({ ok: true });
    expect(localTimeToUtc('2027-03-28T01:15', 'Europe/London')).toEqual({
      ok: false,
      reason: 'NONEXISTENT',
    });
  });
  it('rejects bad input', () => {
    expect(isValidTimeZone('Mars/Olympus')).toBe(false);
    expect(isValidTimeZone('Asia/Kathmandu')).toBe(true);
    expect(localTimeToUtc('2026-02-30T10:00', 'UTC')).toEqual({ ok: false, reason: 'INVALID' });
    expect(localTimeToUtc('2026-12-10 09:00', 'UTC')).toEqual({ ok: false, reason: 'INVALID' });
    expect(localTimeToUtc('2026-12-10T24:00', 'UTC')).toEqual({ ok: false, reason: 'INVALID' });
    expect(localTimeToUtc('2026-12-10T09:00', 'Nowhere/City')).toEqual({
      ok: false,
      reason: 'INVALID',
    });
  });
});
