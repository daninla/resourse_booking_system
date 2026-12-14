import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Observable, Subject, filter } from 'rxjs';

export type BookingChange = 'created' | 'cancelled' | 'rescheduled';

/**
 * What changed, without who did it: enough for a client to refetch the availability of the
 * affected resource and days. Slots that changed are covered by [startAt, endAt) and, for a
 * reschedule, by the previous interval too.
 */
export interface BookingEvent {
  type: BookingChange;
  bookingId: string;
  resourceId: string;
  startAt: string;
  endAt: string;
  /** Reschedule only: where the booking was before (resourceId differs when it moved to another resource). */
  previous?: { resourceId: string; startAt: string; endAt: string };
}

/**
 * In-process event bus behind the SSE endpoint. Events are published only after the transaction
 * that caused them committed. One API instance is assumed; several would need a shared channel
 * (Postgres LISTEN/NOTIFY or Redis pub/sub) — see README.
 */
@Injectable()
export class BookingEventsService implements OnModuleDestroy {
  private readonly subject = new Subject<BookingEvent>();

  publish(...events: BookingEvent[]): void {
    for (const event of events) this.subject.next(event);
  }

  stream(resourceId?: string): Observable<BookingEvent> {
    return this.subject.asObservable().pipe(filter((e) => !resourceId || e.resourceId === resourceId || e.previous?.resourceId === resourceId));
  }

  onModuleDestroy(): void {
    this.subject.complete();
  }
}

export function bookingEvent(
  type: BookingChange,
  b: { id: string; resourceId: string; startAt: Date; endAt: Date },
  previous?: { resourceId: string; startAt: Date; endAt: Date },
): BookingEvent {
  return {
    type,
    bookingId: b.id,
    resourceId: b.resourceId,
    startAt: b.startAt.toISOString(),
    endAt: b.endAt.toISOString(),
    ...(previous && {
      previous: {
        resourceId: previous.resourceId,
        startAt: previous.startAt.toISOString(),
        endAt: previous.endAt.toISOString(),
      },
    }),
  };
}
