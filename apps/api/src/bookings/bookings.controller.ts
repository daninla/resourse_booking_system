import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';
import type { AuthUser } from '../common/auth/auth-user';
import { CurrentUser } from '../common/auth/current-user.decorator';
import { Roles } from '../common/auth/roles.decorator';
import { ErrorResponseDto } from '../common/errors/error-response.dto';
import { IdempotencyService } from '../idempotency/idempotency.service';
import { BookingsService } from './bookings.service';
import { BookingDto, BookingPageDto } from './dto/booking.dto';
import { CreateBookingDto } from './dto/create-booking.dto';
import { ListAllBookingsQuery, ListMyBookingsQuery } from './dto/list-bookings.query';
import { RescheduleBookingDto } from './dto/reschedule-booking.dto';

const RULES_422 =
  'BOOKING_NOT_ALIGNED | BOOKING_DURATION_INVALID | BOOKING_IN_PAST | BOOKING_TOO_FAR | OUTSIDE_WORKING_HOURS';

@ApiTags('bookings')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ type: ErrorResponseDto })
@Controller('bookings')
export class BookingsController {
  constructor(
    private readonly bookings: BookingsService,
    private readonly idempotency: IdempotencyService,
  ) {}

  @Get()
  @Roles('ADMIN')
  @ApiOperation({ summary: 'All bookings with filters (admin), ordered by start time' })
  @ApiOkResponse({ type: BookingPageDto })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'VALIDATION_ERROR | INVALID_CURSOR' })
  @ApiForbiddenResponse({ type: ErrorResponseDto })
  listAll(@Query() query: ListAllBookingsQuery): Promise<BookingPageDto> {
    return this.bookings.listAll(query);
  }

  @Get('me')
  @ApiOperation({ summary: "The caller's bookings: upcoming (soonest first) or past (latest first)" })
  @ApiOkResponse({ type: BookingPageDto })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'VALIDATION_ERROR | INVALID_CURSOR' })
  listMine(@Query() query: ListMyBookingsQuery, @CurrentUser() user: AuthUser): Promise<BookingPageDto> {
    return this.bookings.listMine(query, user);
  }

  @Get(':id')
  @ApiOkResponse({ type: BookingDto })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: "Unknown, or someone else's (non-admin)" })
  get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser): Promise<BookingDto> {
    return this.bookings.getVisible(id, user);
  }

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
    description: `${RULES_422} | ACTIVE_LIMIT_REACHED | IDEMPOTENCY_KEY_REUSED`,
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

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Cancel a booking',
    description: 'The author up to 15 minutes before the start, an admin at any time. The booking is kept with status CANCELLED.',
  })
  @ApiOkResponse({ type: BookingDto })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: "Someone else's booking" })
  @ApiNotFoundResponse({ type: ErrorResponseDto })
  @ApiConflictResponse({ type: ErrorResponseDto, description: 'BOOKING_NOT_ACTIVE' })
  @ApiUnprocessableEntityResponse({ type: ErrorResponseDto, description: 'CANCELLATION_TOO_LATE' })
  async cancel(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser): Promise<BookingDto> {
    return BookingDto.from(await this.bookings.cancel(id, user));
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Reschedule a booking (author only): new time and/or another resource',
    description: 'Atomic: the same booking moves to the new interval (and resource), or nothing changes.',
  })
  @ApiOkResponse({ type: BookingDto })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'VALIDATION_ERROR' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Not the author' })
  @ApiNotFoundResponse({ type: ErrorResponseDto })
  @ApiConflictResponse({ type: ErrorResponseDto, description: 'BOOKING_OVERLAP | BOOKING_NOT_ACTIVE | RESOURCE_INACTIVE' })
  @ApiUnprocessableEntityResponse({ type: ErrorResponseDto, description: `${RULES_422} | BOOKING_ALREADY_STARTED` })
  async reschedule(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RescheduleBookingDto,
    @CurrentUser() user: AuthUser,
  ): Promise<BookingDto> {
    return BookingDto.from(await this.bookings.reschedule(id, dto, user));
  }
}
