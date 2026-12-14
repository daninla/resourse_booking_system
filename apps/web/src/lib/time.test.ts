import { describe, expect, it } from 'vitest';
import { dayStartIso, officeHint, zonesAgree } from './time';

describe('time zone helpers', () => {
  it('officeHint: only when the office clock reads differently', () => {
    const s = '2027-01-15T08:00:00Z';
    const e = '2027-01-15T09:00:00Z';
    expect(officeHint(s, e, 'Europe/Kyiv', 'Europe/Kyiv')).toBeNull();
    expect(officeHint(s, e, 'Europe/Kiev', 'Europe/Kyiv')).toBeNull(); // alias, same clock
    expect(officeHint(s, e, 'America/New_York', 'Europe/Kyiv')).toBe('офіс: 10:00–11:00');
  });

  it('zonesAgree compares winter and summer offsets', () => {
    expect(zonesAgree('Europe/Kyiv', 'Europe/Kyiv')).toBe(true);
    expect(zonesAgree('Europe/Kyiv', 'Europe/Bucharest')).toBe(true); // both EET/EEST
    expect(zonesAgree('Europe/Kyiv', 'Europe/Istanbul')).toBe(false); // +3 all year
  });

  it('dayStartIso: local midnight of a calendar day as an instant', () => {
    expect(dayStartIso('2027-01-15', 'Europe/Kyiv')).toBe('2027-01-14T22:00:00.000Z');
    expect(dayStartIso('2027-07-15', 'Europe/Kyiv')).toBe('2027-07-14T21:00:00.000Z');
    expect(dayStartIso('2027-01-15', 'America/New_York')).toBe('2027-01-15T05:00:00.000Z');
  });
});

describe('time zone options for the resource form', async () => {
  const { timeZoneOptions } = await import('./resource-schema');
  it('always offers UTC (first), Europe/Kyiv and the current value, without duplicates', () => {
    const zones = timeZoneOptions('Asia/Tokyo');
    expect(zones[0]).toBe('UTC');
    expect(zones).toContain('Europe/Kyiv');
    expect(zones).toContain('Asia/Tokyo');
    expect(new Set(zones).size).toBe(zones.length);
  });
});
