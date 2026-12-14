import { useState } from 'react';
import { Link } from 'react-router';
import { useBookingsListMineInfinite } from '@/api/generated/bookings/bookings';
import type { BookingDto, BookingsListMineScope } from '@/api/generated/model';
import { RescheduleDialog } from '@/components/RescheduleDialog';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useCancelBooking, useRescheduleBooking } from '@/hooks/useBookingMutations';
import { useInfiniteScroll } from '@/hooks/useInfiniteScroll';
import { errorMessage } from '@/lib/errors';
import { BOOKING_STATUS_LABEL, RESOURCE_TYPE_LABEL } from '@/lib/labels';
import { useUserTimeZone } from '@/hooks/useTimeZones';
import { formatRange, officeHint } from '@/lib/time';

/** Same rule as the API (BookingPolicy): authors may cancel until 15 minutes before the start. */
const CANCEL_CUTOFF_MS = 15 * 60_000;

export function MyBookingsPage() {
  const [scope, setScope] = useState<BookingsListMineScope>('upcoming');
  const [moving, setMoving] = useState<BookingDto | null>(null);
  const userTz = useUserTimeZone();
  const query = useBookingsListMineInfinite(
    { scope, limit: 10 },
    { query: { initialPageParam: undefined, getNextPageParam: (last) => last.nextCursor ?? undefined } },
  );
  const cancel = useCancelBooking();
  const reschedule = useRescheduleBooking();
  const items = query.data?.pages.flatMap((p) => p.items) ?? [];
  const sentinel = useInfiniteScroll(() => void query.fetchNextPage(), query.hasNextPage && !query.isFetchingNextPage);

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-tight">Мої бронювання</h1>
        <Tabs value={scope} onValueChange={(v) => setScope(v as BookingsListMineScope)}>
          <TabsList>
            <TabsTrigger value="upcoming">Майбутні</TabsTrigger>
            <TabsTrigger value="past">Минулі</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      {query.isError && (
        <Alert variant="destructive">
          <AlertDescription>{errorMessage(query.error)}</AlertDescription>
        </Alert>
      )}

      <ul className="space-y-3" data-testid="my-bookings">
        {items.map((b) => {
          const tz = b.resource?.timezone ?? 'UTC';
          const active = b.status === 'ACTIVE';
          const canChange = active && Date.parse(b.startAt) - Date.now() > 0;
          const canCancel = active && Date.parse(b.startAt) - Date.now() >= CANCEL_CUTOFF_MS;
          return (
            <li key={b.id}>
              <Card className={active ? '' : 'opacity-60'} data-testid="booking-item" data-status={b.status}>
                <CardContent className="flex flex-wrap items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-medium">{b.title}</span>
                      <Badge variant={active ? 'secondary' : 'outline'}>{BOOKING_STATUS_LABEL[b.status]}</Badge>
                    </div>
                    <p className="text-sm text-muted-foreground">
                      <Link to={`/resources/${b.resourceId}`} className="underline-offset-4 hover:underline">
                        {b.resource?.name}
                      </Link>
                      {b.resource && ` · ${RESOURCE_TYPE_LABEL[b.resource.type]}`} · {formatRange(b.startAt, b.endAt, userTz)}
                      {officeHint(b.startAt, b.endAt, userTz, tz) && (
                        <span className="text-xs" data-testid="office-hint"> ({officeHint(b.startAt, b.endAt, userTz, tz)}, {tz})</span>
                      )}
                    </p>
                  </div>
                  {scope === 'upcoming' && active && (
                    <div className="flex gap-2">
                      <Button size="sm" variant="outline" disabled={!canChange} onClick={() => setMoving(b)}>
                        Перенести
                      </Button>
                      <Button
                        size="sm"
                        variant="destructive"
                        disabled={!canCancel}
                        title={canCancel ? undefined : 'Скасувати можна не пізніше ніж за 15 хвилин до початку'}
                        onClick={() => cancel.mutate(b)}
                      >
                        Скасувати
                      </Button>
                    </div>
                  )}
                </CardContent>
              </Card>
            </li>
          );
        })}
        {(query.isPending || query.isFetchingNextPage) &&
          Array.from({ length: 2 }, (_, i) => (
            <li key={`s${i}`}>
              <Skeleton className="h-20 w-full rounded-xl" />
            </li>
          ))}
      </ul>
      {query.isSuccess && items.length === 0 && (
        <p className="py-12 text-center text-muted-foreground">
          {scope === 'upcoming' ? 'Немає майбутніх бронювань. ' : 'Тут поки порожньо.'}
          {scope === 'upcoming' && (
            <Link to="/resources" className="text-foreground underline underline-offset-4">
              Забронювати ресурс
            </Link>
          )}
        </p>
      )}
      <div ref={sentinel} aria-hidden />

      {moving && (
        <RescheduleDialog
          booking={moving}
          onClose={() => setMoving(null)}
          onConfirm={(target) => {
            reschedule.mutate({ booking: moving, target });
            setMoving(null);
          }}
        />
      )}
    </section>
  );
}
