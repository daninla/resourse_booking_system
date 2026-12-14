import { registerDecorator, ValidationOptions } from 'class-validator';

/** True for any time zone the runtime's ICU knows, e.g. Europe/Kyiv, America/New_York, UTC. */
export function isIanaTimeZone(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export function IsIanaTimeZone(options?: ValidationOptions): PropertyDecorator {
  return (target, propertyName) =>
    registerDecorator({
      name: 'isIanaTimeZone',
      target: target.constructor,
      propertyName: propertyName as string,
      options: { message: '$property must be an IANA time zone, e.g. Europe/Kyiv', ...options },
      validator: { validate: isIanaTimeZone },
    });
}
