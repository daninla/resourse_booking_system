import { HttpStatus } from '@nestjs/common';
import type { z } from 'zod';
import { AppException } from '../errors/app.exception';
import { ErrorCode } from '../errors/error-codes';

/**
 * Opaque keyset-pagination cursors: base64url(JSON of the last row's sort key).
 *
 * Opaque to clients (they only echo `nextCursor` back), but not secret: a cursor only says
 * "continue after this key", so a forged one can at most skip rows the caller may see anyway.
 * The decoded value is validated against a schema so a tampered cursor is a 400, never a 500.
 */
export function encodeCursor(key: Record<string, string | number>): string {
  return Buffer.from(JSON.stringify(key), 'utf8').toString('base64url');
}

export function decodeCursor<T>(raw: string, schema: z.ZodType<T>): T {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
  } catch {
    throw invalidCursor();
  }
  const result = schema.safeParse(parsed);
  if (!result.success) throw invalidCursor();
  return result.data;
}

function invalidCursor(): AppException {
  return new AppException(ErrorCode.INVALID_CURSOR, 'Invalid pagination cursor', HttpStatus.BAD_REQUEST);
}

/**
 * Turns `limit + 1` fetched rows into one page: the extra row only proves there is a next page;
 * the cursor points at the last row actually returned.
 */
export function toPage<Row, Item>(
  rows: Row[],
  limit: number,
  cursorOf: (row: Row) => Record<string, string | number>,
  map: (row: Row) => Item,
): { items: Item[]; nextCursor: string | null } {
  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  return {
    items: pageRows.map(map),
    nextCursor: hasMore ? encodeCursor(cursorOf(pageRows[pageRows.length - 1])) : null,
  };
}
