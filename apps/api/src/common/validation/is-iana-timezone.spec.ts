import { isIanaTimeZone } from './is-iana-timezone';

describe('isIanaTimeZone', () => {
  it.each(['Europe/Kyiv', 'America/New_York', 'Asia/Kolkata', 'UTC'])('accepts %s', (tz) => {
    expect(isIanaTimeZone(tz)).toBe(true);
  });

  it.each(['', 'Mars/Phobos', 'Europe Kyiv', '+02:00x', 'x'.repeat(65)])('rejects %p', (tz) => {
    expect(isIanaTimeZone(tz)).toBe(false);
  });

  it.each([null, undefined, 42, {}])('rejects non-strings (%p)', (value) => {
    expect(isIanaTimeZone(value)).toBe(false);
  });
});
