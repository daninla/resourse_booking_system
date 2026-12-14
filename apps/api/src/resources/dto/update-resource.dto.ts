import { ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { IsBoolean, IsOptional } from 'class-validator';
import { CreateResourceDto } from './create-resource.dto';

/**
 * Every field optional. `workingHours` is replaced as a whole (both start and end).
 * Changing hours or time zone does not touch existing bookings.
 */
export class UpdateResourceDto extends PartialType(CreateResourceDto) {
  @ApiPropertyOptional({
    description:
      'false deactivates the resource and, in the same transaction, cancels its bookings that have not started yet',
  })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
