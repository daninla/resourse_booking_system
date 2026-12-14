import { AppException } from '../common/errors/app.exception';
import { IdempotencyService, stableStringify } from './idempotency.service';

describe('IdempotencyService helpers', () => {
  it('stableStringify ignores key order and undefined fields, keeps arrays ordered', () => {
    expect(stableStringify({ b: 1, a: { d: [2, 1], c: 'x' }, u: undefined })).toBe('{"a":{"c":"x","d":[2,1]},"b":1}');
    expect(stableStringify({ a: 1, b: 2 })).toBe(stableStringify({ b: 2, a: 1 }));
    expect(stableStringify([1, 2])).not.toBe(stableStringify([2, 1]));
  });

  it('fingerprint depends on method, route and body', () => {
    const fp = IdempotencyService.fingerprint;
    const body = { resourceId: 'r', startAt: 's', endAt: 'e', title: 't' };
    expect(fp('POST', '/bookings', body)).toBe(fp('POST', '/bookings', { ...body }));
    expect(fp('POST', '/bookings', body)).not.toBe(fp('POST', '/bookings', { ...body, title: 'other' }));
    expect(fp('POST', '/bookings', body)).not.toBe(fp('PATCH', '/bookings', body));
    expect(fp('POST', '/bookings', body)).toMatch(/^[0-9a-f]{64}$/);
  });

  it.each(['3f1c2a9e-7a51-4d6b-9f0e-2b8f2e0c1d55', 'order-42', 'A'.repeat(255)])('accepts key %s', (key) => {
    expect(() => IdempotencyService.assertValidKey(key)).not.toThrow();
  });

  it.each(['', 'has space', 'кирилиця', 'A'.repeat(256), 'tab\tinside'])('rejects key %j with 400', (key) => {
    expect(() => IdempotencyService.assertValidKey(key)).toThrow(AppException);
  });
});
