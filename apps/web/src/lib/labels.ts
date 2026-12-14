import type { BookingStatus, ResourceType } from '@/api/generated/model';

export const RESOURCE_TYPE_LABEL: Record<ResourceType, string> = {
  ROOM: 'Переговорна',
  DESK: 'Робоче місце',
  EQUIPMENT: 'Обладнання',
};

export const BOOKING_STATUS_LABEL: Record<BookingStatus, string> = {
  ACTIVE: 'Активне',
  CANCELLED: 'Скасоване',
};
