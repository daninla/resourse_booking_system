import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsISO8601, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const WITH_OFFSET = /(Z|[+-]\d{2}:\d{2})$/;
const OFFSET_MESSAGE = '$property must include a time zone designator (Z or ±HH:MM)';

/** Move a booking to another interval and/or resource (atomic UPDATE of the same row). */
export class RescheduleBookingDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Move to another resource; omitted = keep the current one' })
  @IsOptional()
  @IsUUID()
  resourceId?: string;

  @ApiProperty({ example: '2027-03-10T12:00:00Z' })
  @IsISO8601({ strict: true, strictSeparator: true })
  @Matches(WITH_OFFSET, { message: OFFSET_MESSAGE })
  startAt: string;

  @ApiProperty({ example: '2027-03-10T13:00:00Z' })
  @IsISO8601({ strict: true, strictSeparator: true })
  @Matches(WITH_OFFSET, { message: OFFSET_MESSAGE })
  endAt: string;

  @ApiPropertyOptional({ minLength: 1, maxLength: 200 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title?: string;
}
