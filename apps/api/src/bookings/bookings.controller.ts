import { Body, Controller, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { AuthUser } from '../common/auth/auth-user';
import { CurrentUser } from '../common/auth/current-user.decorator';
import { ErrorResponseDto } from '../common/errors/error-response.dto';
import { BookingsService } from './bookings.service';
import { BookingDto } from './dto/booking.dto';
import { CreateBookingDto } from './dto/create-booking.dto';

@ApiTags('bookings')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ type: ErrorResponseDto })
@Controller('bookings')
export class BookingsController {
  constructor(private readonly bookings: BookingsService) {}

  @Post()
  @ApiOperation({
    summary: 'Book a resource',
    description:
      'Times are UTC instants on the 15-minute grid; the interval must fit the working hours of the ' +
      'resource in its own time zone.',
  })
  @ApiCreatedResponse({ type: BookingDto })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'VALIDATION_ERROR (malformed request)' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Unknown resource' })
  @ApiConflictResponse({ type: ErrorResponseDto, description: 'BOOKING_OVERLAP | RESOURCE_INACTIVE' })
  @ApiUnprocessableEntityResponse({
    type: ErrorResponseDto,
    description:
      'BOOKING_NOT_ALIGNED | BOOKING_DURATION_INVALID | BOOKING_IN_PAST | BOOKING_TOO_FAR | ' +
      'OUTSIDE_WORKING_HOURS | ACTIVE_LIMIT_REACHED',
  })
  async create(@Body() dto: CreateBookingDto, @CurrentUser() user: AuthUser): Promise<BookingDto> {
    return BookingDto.from(await this.bookings.create(dto, user));
  }
}
