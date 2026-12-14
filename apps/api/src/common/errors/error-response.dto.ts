import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/** Single error shape for every non-2xx response. */
export class ErrorResponseDto {
  @ApiProperty({ example: 'VALIDATION_ERROR' })
  code: string;

  @ApiProperty({ example: 'Validation failed' })
  message: string;

  @ApiPropertyOptional({
    description: 'Extra context, e.g. per-field validation errors',
    example: [{ field: 'email', messages: ['email must be an email'] }],
  })
  details?: unknown;
}
