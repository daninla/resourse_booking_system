import { Controller, MessageEvent, ParseUUIDPipe, Query, Sse } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { interval, map, merge, Observable } from 'rxjs';
import { BookingEventsService } from './booking-events.service';

/** Comment-like keep-alive so proxies do not close an idle stream. */
export const HEARTBEAT_MS = 25_000;

@ApiTags('events')
@ApiBearerAuth()
@Controller('events')
export class EventsController {
  constructor(private readonly events: BookingEventsService) {}

  @Sse('bookings')
  @ApiOperation({
    summary: 'Server-Sent Events: booking changes (live slot updates)',
    description:
      'text/event-stream. Event `booking` carries {type, bookingId, resourceId, startAt, endAt, previous?}; ' +
      '`heartbeat` every 25 s. Needs the Bearer header, so browsers use a fetch-based SSE client ' +
      '(the native EventSource cannot send headers, and tokens in URLs leak into logs).',
  })
  @ApiQuery({ name: 'resourceId', required: false, description: 'Only events of this resource' })
  @ApiOkResponse({ description: 'text/event-stream' })
  stream(
    @Query('resourceId', new ParseUUIDPipe({ optional: true })) resourceId?: string,
  ): Observable<MessageEvent> {
    return merge(
      this.events.stream(resourceId).pipe(map((data): MessageEvent => ({ type: 'booking', data }))),
      interval(HEARTBEAT_MS).pipe(map((): MessageEvent => ({ type: 'heartbeat', data: {} }))),
    );
  }
}
