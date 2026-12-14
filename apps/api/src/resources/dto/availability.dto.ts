import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ValidateBy } from 'class-validator';
import { isCalendarDate } from '../../common/time/zoned-time';
import { WorkingHoursDto } from './working-hours.dto';

const SLOT_STATUSES = ['FREE', 'BOOKED', 'PAST', 'TOO_FAR'] as const;

export class AvailabilityQuery {
  @ApiProperty({ example: '2027-03-28', description: 'Calendar day in the resource time zone' })
  @ValidateBy({
    name: 'isCalendarDate',
    validator: {
      validate: (v: unknown) => typeof v === 'string' && isCalendarDate(v),
      defaultMessage: () => 'date must be an existing calendar day in YYYY-MM-DD format',
    },
  })
  date: string;
}

export class SlotDto {
  @ApiProperty({ description: 'UTC instant (unique key: local times can repeat on DST fall-back)' })
  startAt: Date;

  @ApiProperty()
  endAt: Date;

  @ApiProperty({ example: '09:15', description: 'Start, wall-clock time in the resource time zone' })
  local: string;

  @ApiProperty({
    enum: SLOT_STATUSES,
    enumName: 'SlotStatus',
    description:
      'BOOKED: an active booking overlaps it; PAST: already started; TOO_FAR: beyond the 30-day horizon',
  })
  status: (typeof SLOT_STATUSES)[number];

  @ApiPropertyOptional({ description: 'Present (true) only when the booking is the caller’s own' })
  mine?: true;

  @ApiPropertyOptional({ format: 'uuid', description: 'Only for the caller’s own bookings' })
  bookingId?: string;
}

export class AvailabilityDto {
  @ApiProperty({ format: 'uuid' })
  resourceId: string;

  @ApiProperty({ example: '2027-03-28' })
  date: string;

  @ApiProperty({ example: 'Europe/Kyiv' })
  timezone: string;

  @ApiProperty({ type: WorkingHoursDto })
  workingHours: WorkingHoursDto;

  @ApiProperty({ example: 15 })
  slotMinutes: number;

  @ApiProperty({ type: [SlotDto], description: 'Every slot of the working day, in time order' })
  slots: SlotDto[];
}
