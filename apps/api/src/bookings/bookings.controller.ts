import { Body, Controller, Headers, Post, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';
import type { AuthUser } from '../common/auth/auth-user';
import { CurrentUser } from '../common/auth/current-user.decorator';
import { ErrorResponseDto } from '../common/errors/error-response.dto';
import { IdempotencyService } from '../idempotency/idempotency.service';
import { BookingsService } from './bookings.service';
import { BookingDto } from './dto/booking.dto';
import { CreateBookingDto } from './dto/create-booking.dto';

@ApiTags('bookings')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ type: ErrorResponseDto })
@Controller('bookings')
export class BookingsController {
  constructor(
    private readonly bookings: BookingsService,
    private readonly idempotency: IdempotencyService,
  ) {}

  @Post()
  @ApiOperation({
    summary: 'Book a resource',
    description:
      'Times are UTC instants on the 15-minute grid; the interval must fit the working hours of the ' +
      'resource in its own time zone.',
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description:
      'Optional, e.g. a UUID. Retrying with the same key and body returns the stored response ' +
      '(header Idempotent-Replayed: true) instead of booking again. Remembered for 24 h per user.',
  })
  @ApiCreatedResponse({ type: BookingDto })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'VALIDATION_ERROR (malformed request)' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Unknown resource' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'BOOKING_OVERLAP | RESOURCE_INACTIVE | IDEMPOTENCY_IN_PROGRESS',
  })
  @ApiUnprocessableEntityResponse({
    type: ErrorResponseDto,
    description:
      'BOOKING_NOT_ALIGNED | BOOKING_DURATION_INVALID | BOOKING_IN_PAST | BOOKING_TOO_FAR | ' +
      'OUTSIDE_WORKING_HOURS | ACTIVE_LIMIT_REACHED | IDEMPOTENCY_KEY_REUSED',
  })
  async create(
    @Body() dto: CreateBookingDto,
    @CurrentUser() user: AuthUser,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<unknown> {
    if (key === undefined) return BookingDto.from(await this.bookings.create(dto, user));

    const result = await this.idempotency.run(
      { userId: user.id, key, requestHash: IdempotencyService.fingerprint('POST', '/bookings', dto) },
      async (claimId) => ({
        status: 201,
        body: BookingDto.from(await this.bookings.create(dto, user, { idempotencyClaimId: claimId })),
      }),
    );
    res.status(result.status);
    if (result.replayed) res.setHeader('Idempotent-Replayed', 'true');
    return result.body;
  }
}
