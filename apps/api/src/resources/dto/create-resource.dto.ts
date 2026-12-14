import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsDefined,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { ResourceType } from '../../generated/prisma/enums';
import { IsIanaTimeZone } from '../../common/validation/is-iana-timezone';
import { WorkingHoursDto } from './working-hours.dto';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class CreateResourceDto {
  @ApiProperty({ minLength: 1, maxLength: 100, example: 'Meeting room «Dnipro»' })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name: string;

  @ApiProperty({ enum: ResourceType, enumName: 'ResourceType' })
  @IsEnum(ResourceType)
  type: ResourceType;

  @ApiProperty({ minimum: 1, maximum: 1000, example: 8 })
  @IsInt()
  @Min(1)
  @Max(1000)
  capacity: number;

  @ApiPropertyOptional({ example: 'Europe/Kyiv', description: 'Office IANA time zone; defaults to Europe/Kyiv' })
  @IsOptional()
  @IsIanaTimeZone()
  timezone?: string;

  @ApiProperty({ type: WorkingHoursDto })
  @IsDefined()
  @ValidateNested()
  @Type(() => WorkingHoursDto)
  workingHours: WorkingHoursDto;
}
