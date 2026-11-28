import { AppError } from './errors.js';

/**
 * Keyset pagination shared by the list endpoints.
 *
 * A cursor is the last row's `(created_at, id)`, encoded so clients cannot
 * hand-craft an offset that gets slower as the table grows. The tuple is
 * stable because `id` breaks ties between rows created in the same millisecond.
 */
export interface PageCursor {
  createdAt: Date;
  id: string;
}

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function encodeCursor(cursor: PageCursor): string {
  return Buffer.from(`${cursor.createdAt.getTime()}.${cursor.id}`, 'utf8').toString('base64url');
}

export function decodeCursor(raw: string): PageCursor | null {
  const decoded = Buffer.from(raw, 'base64url').toString('utf8');
  const separator = decoded.indexOf('.');

  if (separator === -1) {
    return null;
  }

  const millis = Number(decoded.slice(0, separator));
  const id = decoded.slice(separator + 1);

  if (!Number.isSafeInteger(millis) || millis <= 0 || !UUID_PATTERN.test(id)) {
    return null;
  }

  return { createdAt: new Date(millis), id };
}

export function invalidCursor(): AppError {
  return new AppError({
    status: 400,
    code: 'VALIDATION_ERROR',
    message: 'The pagination cursor is invalid.',
  });
}

export function invalidQuery(error: {
  issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>;
}): AppError {
  return new AppError({
    status: 400,
    code: 'VALIDATION_ERROR',
    message: 'Invalid query parameters.',
    errors: error.issues.map((issue) => ({
      path: issue.path.map(String).join('.') || '(query)',
      message: issue.message,
    })),
  });
}
