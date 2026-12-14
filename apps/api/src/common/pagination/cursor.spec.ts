import { z } from 'zod';
import { AppException } from '../errors/app.exception';
import { decodeCursor, encodeCursor, toPage } from './cursor';

const schema = z.object({ name: z.string(), id: z.uuid() });
const id = '7d0c4c1e-3b0a-4c39-9a52-0d0f6a3c2b11';

function expectInvalid(raw: string) {
  try {
    decodeCursor(raw, schema);
    throw new Error('expected decodeCursor to throw');
  } catch (error) {
    expect(error).toBeInstanceOf(AppException);
    expect((error as AppException).code).toBe('INVALID_CURSOR');
    expect((error as AppException).getStatus()).toBe(400);
  }
}

describe('cursor', () => {
  it('round-trips a key, including non-ASCII text', () => {
    const key = { name: 'Переговорна «Дніпро» 💡', id };
    const raw = encodeCursor(key);
    expect(raw).toMatch(/^[A-Za-z0-9_-]+$/); // URL-safe, no padding
    expect(decodeCursor(raw, schema)).toEqual(key);
  });

  it.each([
    ['not base64 JSON', 'garbage!!'],
    ['valid JSON, wrong shape', encodeCursor({ foo: 1 })],
    ['id is not a uuid', encodeCursor({ name: 'a', id: "1' OR 1=1" })],
    ['empty string', ''],
  ])('rejects %s with 400 INVALID_CURSOR', (_label, raw) => {
    expectInvalid(raw);
  });

  describe('toPage', () => {
    const rows = [1, 2, 3].map((n) => ({ n }));
    const cursorOf = (r: { n: number }) => ({ n: r.n });
    const map = (r: { n: number }) => r.n;

    it('limit + 1 rows → limit items and a cursor at the last returned row', () => {
      const page = toPage(rows, 2, cursorOf, map);
      expect(page.items).toEqual([1, 2]);
      expect(page.nextCursor).toBe(encodeCursor({ n: 2 }));
    });

    it('limit rows or fewer → last page, nextCursor null', () => {
      expect(toPage(rows, 3, cursorOf, map)).toEqual({ items: [1, 2, 3], nextCursor: null });
      expect(toPage([], 3, cursorOf, map)).toEqual({ items: [], nextCursor: null });
    });
  });
});
