import type { FieldValues, Path, UseFormSetError } from 'react-hook-form';
import { ApiError } from '@/api/http';
import { errorMessage } from '@/lib/errors';

/** Error codes that belong to one field rather than to the whole form. */
const CODE_FIELD: Record<string, string> = {
  EMAIL_TAKEN: 'email',
};

/**
 * Puts server errors next to the fields they are about: VALIDATION_ERROR details
 * (`[{ field, messages }]`, nested fields dotted like `workingHours.end`) and field-specific codes.
 * `fieldMap` renames API fields to form fields. Returns a message for the rest of the error
 * (shown above the form), or null when everything landed on a field.
 */
export function applyServerErrors<T extends FieldValues>(
  error: unknown,
  setError: UseFormSetError<T>,
  fields: readonly Path<T>[],
  fieldMap: Record<string, Path<T>> = {},
): string | null {
  if (!(error instanceof ApiError)) return errorMessage(error);
  const known = (name: string) => (fieldMap[name] ?? (fields.includes(name as Path<T>) ? name : null)) as Path<T> | null;

  const codeField = CODE_FIELD[error.code] && known(CODE_FIELD[error.code]);
  if (codeField) {
    setError(codeField, { type: 'server', message: errorMessage(error) });
    return null;
  }
  if (error.code === 'VALIDATION_ERROR' && Array.isArray(error.details)) {
    let unplaced = false;
    for (const d of error.details as Array<{ field?: string; messages?: string[] }>) {
      const field = d.field ? known(d.field) : null;
      if (field) setError(field, { type: 'server', message: d.messages?.[0] ?? 'Некоректне значення' });
      else unplaced = true;
    }
    return unplaced ? errorMessage(error) : null;
  }
  return errorMessage(error);
}
