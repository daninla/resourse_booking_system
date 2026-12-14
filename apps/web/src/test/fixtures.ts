import type { AuthResponseDto, AvailabilityDto, BookingDto, ResourceDto, SlotDto, UserDto } from '@/api/generated/model';

export const user: UserDto = {
  id: 'u1',
  email: 'alice@example.com',
  role: 'USER',
  timezone: 'Europe/Kyiv',
  createdAt: '2026-01-01T00:00:00.000Z',
};

export const auth = (token = 'token-1'): AuthResponseDto => ({ accessToken: token, tokenType: 'Bearer', expiresIn: 900, user });

export const resource: ResourceDto = {
  id: 'r1',
  name: 'Переговорна «Дніпро»',
  type: 'ROOM',
  capacity: 8,
  isActive: true,
  timezone: 'Europe/Kyiv',
  workingHours: { start: '09:00', end: '11:00' },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

/** 09:00–11:00 Kyiv (UTC+2 in winter) on 2027-01-15: 8 slots. */
export function availability(overrides: Partial<Record<string, Partial<SlotDto>>> = {}): AvailabilityDto {
  const slots: SlotDto[] = Array.from({ length: 8 }, (_, i) => {
    const start = Date.parse('2027-01-15T07:00:00.000Z') + i * 15 * 60_000;
    const local = `${String(9 + Math.floor(i / 4)).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')}`;
    return {
      startAt: new Date(start).toISOString(),
      endAt: new Date(start + 15 * 60_000).toISOString(),
      local,
      status: 'FREE',
      ...overrides[local],
    } as SlotDto;
  });
  return { resourceId: 'r1', date: '2027-01-15', timezone: 'Europe/Kyiv', workingHours: { start: '09:00', end: '11:00' }, slotMinutes: 15, slots };
}

export function booking(overrides: Partial<BookingDto> = {}): BookingDto {
  return {
    id: 'b1',
    resourceId: 'r1',
    userId: 'u1',
    title: 'Планування',
    startAt: '2027-01-15T08:00:00.000Z',
    endAt: '2027-01-15T09:00:00.000Z',
    status: 'ACTIVE',
    cancelledAt: null,
    cancelledBy: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    resource: { id: 'r1', name: 'Переговорна «Дніпро»', type: 'ROOM', timezone: 'Europe/Kyiv' },
    ...overrides,
  };
}
