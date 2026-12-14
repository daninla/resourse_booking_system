import { ApiProperty } from '@nestjs/swagger';
import { Matches, ValidateBy, ValidationArguments } from 'class-validator';
import { QUARTER_TIME_PATTERN, timeOfDayToMinutes } from '../../common/time/time-of-day';

const GRID_MESSAGE = '$property must be HH:mm on a 15-minute grid (00:00–23:45)';

/** `end` must be later than `start` of the same object: overnight ranges are not supported. */
function IsAfterStart(): PropertyDecorator {
  return ValidateBy({
    name: 'isAfterStart',
    validator: {
      validate: (end: unknown, args?: ValidationArguments) => {
        const start = (args?.object as Partial<WorkingHoursDto>).start;
        // Malformed values are already reported by @Matches; do not add a second message.
        if (typeof end !== 'string' || typeof start !== 'string') return true;
        if (!QUARTER_TIME_PATTERN.test(end) || !QUARTER_TIME_PATTERN.test(start)) return true;
        return timeOfDayToMinutes(end) > timeOfDayToMinutes(start);
      },
      defaultMessage: () => 'end must be later than start (overnight ranges are not supported)',
    },
  });
}

/** Daily opening hours, wall-clock time in the resource's time zone. Same every day. */
export class WorkingHoursDto {
  @ApiProperty({ example: '09:00', pattern: QUARTER_TIME_PATTERN.source })
  @Matches(QUARTER_TIME_PATTERN, { message: GRID_MESSAGE })
  start: string;

  @ApiProperty({ example: '18:00', pattern: QUARTER_TIME_PATTERN.source })
  @Matches(QUARTER_TIME_PATTERN, { message: GRID_MESSAGE })
  @IsAfterStart()
  end: string;
}
