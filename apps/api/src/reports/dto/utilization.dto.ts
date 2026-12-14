import { ApiProperty } from '@nestjs/swagger';
import { IsISO8601, Matches } from 'class-validator';
import { ResourceType } from '../../generated/prisma/enums';

const WITH_OFFSET = /(Z|[+-]\d{2}:\d{2})$/;

export class UtilizationQuery {
  @ApiProperty({ example: '2026-12-01T00:00:00Z', description: 'Period start, inclusive (ISO 8601 with offset)' })
  @IsISO8601({ strict: true, strictSeparator: true })
  @Matches(WITH_OFFSET, { message: '$property must include a time zone designator (Z or ±HH:MM)' })
  from: string;

  @ApiProperty({ example: '2027-01-01T00:00:00Z', description: 'Period end, exclusive' })
  @IsISO8601({ strict: true, strictSeparator: true })
  @Matches(WITH_OFFSET, { message: '$property must include a time zone designator (Z or ±HH:MM)' })
  to: string;
}

export class UtilizationRowDto {
  @ApiProperty({ format: 'uuid' })
  resourceId: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: ResourceType, enumName: 'ResourceType' })
  type: ResourceType;

  @ApiProperty()
  isActive: boolean;

  @ApiProperty({ description: 'Active bookings overlapping the period' })
  bookingsCount: number;

  @ApiProperty({ description: 'Booked hours, counted only inside the period' })
  bookedHours: number;

  @ApiProperty({ description: 'Working hours of the resource inside the period (its own time zone, DST-aware)' })
  availableHours: number;

  @ApiProperty({ description: 'bookedHours / availableHours, percent, 1 decimal' })
  utilizationPct: number;

  @ApiProperty({ description: 'RANK() by utilization within the resource type (1 = busiest; ties share a rank)' })
  rankInType: number;
}

export class UtilizationReportDto {
  @ApiProperty()
  from: Date;

  @ApiProperty()
  to: Date;

  @ApiProperty({ type: [UtilizationRowDto] })
  items: UtilizationRowDto[];
}
