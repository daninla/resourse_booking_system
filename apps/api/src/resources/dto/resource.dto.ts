import { ApiProperty } from '@nestjs/swagger';
import type { Resource } from '../../generated/prisma/client';
import { ResourceType } from '../../generated/prisma/enums';
import { dateToTimeOfDay } from '../../common/time/time-of-day';
import { WorkingHoursDto } from './working-hours.dto';

export class ResourceDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'Meeting room «Dnipro»' })
  name: string;

  @ApiProperty({ enum: ResourceType, enumName: 'ResourceType' })
  type: ResourceType;

  @ApiProperty({ example: 8, description: 'Seats / units' })
  capacity: number;

  @ApiProperty({ description: 'Inactive resources cannot be booked and are hidden from users' })
  isActive: boolean;

  @ApiProperty({ example: 'Europe/Kyiv', description: 'Office IANA time zone of workingHours' })
  timezone: string;

  @ApiProperty({ type: WorkingHoursDto })
  workingHours: WorkingHoursDto;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;

  static from(r: Resource): ResourceDto {
    return {
      id: r.id,
      name: r.name,
      type: r.type,
      capacity: r.capacity,
      isActive: r.isActive,
      timezone: r.timezone,
      workingHours: { start: dateToTimeOfDay(r.workStart), end: dateToTimeOfDay(r.workEnd) },
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    };
  }
}

export class ResourcePageDto {
  @ApiProperty({ type: [ResourceDto] })
  items: ResourceDto[];

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Pass as `cursor` to get the next page; null on the last page',
  })
  nextCursor: string | null;
}
