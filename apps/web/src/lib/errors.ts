import { ApiError } from '@/api/http';

const MESSAGES: Record<string, string> = {
  VALIDATION_ERROR: 'Перевірте введені дані',
  INVALID_CREDENTIALS: 'Невірний email або пароль',
  EMAIL_TAKEN: 'Цей email уже зареєстровано',
  BOOKING_OVERLAP: 'Цей час щойно зайняли. Оберіть інший',
  RESOURCE_INACTIVE: 'Ресурс деактивовано, бронювати його не можна',
  BOOKING_NOT_ALIGNED: 'Час має бути кратним 15 хвилинам',
  BOOKING_DURATION_INVALID: 'Тривалість — від 15 хвилин до 4 годин',
  BOOKING_IN_PAST: 'Не можна бронювати час, що вже минув',
  BOOKING_TOO_FAR: 'Бронювати можна щонайбільше на 30 днів уперед',
  OUTSIDE_WORKING_HOURS: 'Цей час поза робочими годинами ресурсу',
  ACTIVE_LIMIT_REACHED: 'У вас уже 3 активні бронювання — це максимум',
  CANCELLATION_TOO_LATE: 'Скасувати можна не пізніше ніж за 15 хвилин до початку',
  BOOKING_NOT_ACTIVE: 'Бронювання вже скасовано',
  BOOKING_ALREADY_STARTED: 'Бронювання вже почалося',
  IDEMPOTENCY_IN_PROGRESS: 'Запит ще обробляється, зачекайте',
  FORBIDDEN: 'Недостатньо прав',
  NOT_FOUND: 'Не знайдено',
};

/** User-facing Ukrainian text for an API error (falls back to a generic message). */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'TOO_MANY_REQUESTS') {
      const seconds = (error.details as { retryAfterSeconds?: number } | undefined)?.retryAfterSeconds;
      return seconds ? `Забагато спроб. Спробуйте через ${seconds} с` : 'Забагато спроб. Спробуйте пізніше';
    }
    return MESSAGES[error.code] ?? 'Щось пішло не так. Спробуйте ще раз';
  }
  return 'Немає зʼєднання з сервером';
}
