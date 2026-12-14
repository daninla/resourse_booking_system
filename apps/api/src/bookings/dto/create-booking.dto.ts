import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsISO8601, IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
/** An instant must say which one it is: a bare local time would be read in the server's zone. */
const WITH_OFFSET = /(Z|[+-]\d{2}:\d{2})$/;
const OFFSET_MESSAGE = '$property must include a time zone designator (Z or ±HH:MM)';

export class CreateBookingDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  resourceId: string;

  @ApiProperty({ example: '2027-03-10T08:00:00Z', description: 'ISO 8601 instant, on the 15-minute grid' })
  @IsISO8601({ strict: true, strictSeparator: true })
  @Matches(WITH_OFFSET, { message: OFFSET_MESSAGE })
  startAt: string;

  @ApiProperty({ example: '2027-03-10T09:00:00Z', description: 'Exclusive end: [startAt, endAt)' })
  @IsISO8601({ strict: true, strictSeparator: true })
  @Matches(WITH_OFFSET, { message: OFFSET_MESSAGE })
  endAt: string;

  @ApiProperty({ minLength: 1, maxLength: 200, example: 'Sprint planning' })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title: string;
}
