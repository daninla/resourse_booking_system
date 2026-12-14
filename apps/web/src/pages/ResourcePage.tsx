import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ChevronLeft, ChevronRight, Radio } from 'lucide-react';
import { useCallback, useState } from 'react';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';
import type { ResourceDto } from '@/api/generated/model';
import { useResourcesAvailability, useResourcesGet } from '@/api/generated/resources/resources';
import { BookingDialog } from '@/components/BookingDialog';
import { SlotGrid, SlotLegend } from '@/components/SlotGrid';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useBookingEvents } from '@/hooks/useBookingEvents';
import { useCreateBooking } from '@/hooks/useBookingMutations';
import { useUserTimeZone } from '@/hooks/useTimeZones';
import { bookingIntervalError } from '@/lib/booking-rules';
import { errorMessage } from '@/lib/errors';
import { RESOURCE_TYPE_LABEL } from '@/lib/labels';
import { invalidateAvailability } from '@/lib/query-keys';
import { rangeBounds, selectSlot, type SlotRange } from '@/lib/slot-selection';
import { formatDayLabel, formatDuration, formatTimeRange, officeHint, shiftDate, todayInZone, zonesAgree } from '@/lib/time';

const HORIZON_DAYS = 30;

export function ResourcePage() {
  const { id = '' } = useParams();
  const resource = useResourcesGet(id);

  if (resource.isPending) return <Skeleton className="h-96 w-full" />;
  if (resource.isError) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{errorMessage(resource.error)}</AlertDescription>
      </Alert>
    );
  }
  return <ResourceSchedule key={id} resource={resource.data} />;
}

function ResourceSchedule({ resource }: { resource: ResourceDto }) {
  const queryClient = useQueryClient();
  const userTz = useUserTimeZone();
  const sameZone = zonesAgree(userTz, resource.timezone);
  const today = todayInZone(resource.timezone);
  const [date, setDate] = useState(today);
  const [selection, setSelection] = useState<SlotRange | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());

  const availability = useResourcesAvailability(resource.id, { date });
  const createBooking = useCreateBooking(resource.id, date);
  const slots = availability.data?.slots ?? [];

  // Someone else booked / cancelled: refetch this resource's availability.
  const live = useBookingEvents(
    resource.id,
    useCallback(() => void invalidateAvailability(queryClient, resource.id), [queryClient, resource.id]),
  );

  const goTo = (next: string) => {
    setDate(next);
    setSelection(null);
  };
  const lastDay = shiftDate(today, HORIZON_DAYS);
  const bounds = selection ? rangeBounds(slots, selection) : null;
  const hint = bounds && officeHint(bounds.startAt, bounds.endAt, userTz, resource.timezone);
  const summary = bounds
    ? `${formatDayLabel(date)}, ${formatTimeRange(bounds.startAt, bounds.endAt, userTz)}${hint ? ` (${hint})` : ''} · ${formatDuration(bounds.minutes)}`
    : '';

  const confirm = (title: string) => {
    if (!bounds) return;
    // The grid only offers valid ranges, but the clock moves on while the dialog is open.
    const invalid = bookingIntervalError(resource, bounds.startAt, bounds.endAt);
    if (invalid) {
      setDialogOpen(false);
      toast.error(invalid);
      return;
    }
    setDialogOpen(false);
    setSelection(null);
    createBooking.mutate(
      { body: { resourceId: resource.id, startAt: bounds.startAt, endAt: bounds.endAt, title }, idempotencyKey },
      // A new attempt gets a new key only once this one is settled (a retry of it reuses the key).
      { onSettled: () => setIdempotencyKey(crypto.randomUUID()) },
    );
  };

  return (
    <section className="space-y-6">
      <Link to="/resources" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden /> Усі ресурси
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">{resource.name}</h1>
          <p className="text-sm text-muted-foreground">
            {RESOURCE_TYPE_LABEL[resource.type]} · місць: {resource.capacity} · працює {resource.workingHours.start}–{resource.workingHours.end}
          </p>
          <p className="text-xs text-muted-foreground" data-testid="tz-note">
            {sameZone
              ? `Час указано за часовим поясом офісу: ${resource.timezone}`
              : `Час указано за вашим поясом (${userTz}); дрібним — час офісу (${resource.timezone}). Дати — за календарем офісу.`}
          </p>
        </div>
        <Badge variant={live ? 'secondary' : 'outline'} className="gap-1.5" data-testid="live-indicator" data-live={live}>
          <Radio className={live ? 'size-3 text-emerald-600' : 'size-3'} aria-hidden />
          {live ? 'Оновлення наживо' : 'Офлайн'}
        </Badge>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="icon" aria-label="Попередній день" disabled={date <= today} onClick={() => goTo(shiftDate(date, -1))}>
          <ChevronLeft />
        </Button>
        <Input
          type="date"
          className="w-40"
          aria-label="Дата"
          value={date}
          min={today}
          max={lastDay}
          onChange={(e) => e.target.value && goTo(e.target.value)}
        />
        <Button variant="outline" size="icon" aria-label="Наступний день" disabled={date >= lastDay} onClick={() => goTo(shiftDate(date, 1))}>
          <ChevronRight />
        </Button>
        <span className="text-sm text-muted-foreground first-letter:uppercase">{formatDayLabel(date)}</span>
      </div>

      <SlotLegend />

      {availability.isPending ? (
        <Skeleton className="h-48 w-full" />
      ) : availability.isError ? (
        <Alert variant="destructive">
          <AlertDescription>{errorMessage(availability.error)}</AlertDescription>
        </Alert>
      ) : (
        <SlotGrid
          slots={slots}
          selection={selection}
          userTimeZone={userTz}
          onSelect={(i) => setSelection((cur) => selectSlot(slots, cur, i))}
        />
      )}

      <div className="sticky bottom-0 flex min-h-14 flex-wrap items-center justify-between gap-3 border-t bg-background/95 py-3 backdrop-blur">
        <p className="text-sm" data-testid="selection-summary">
          {selection ? summary : 'Оберіть початок, потім кінець (до 4 годин)'}
        </p>
        <Button disabled={!selection} onClick={() => setDialogOpen(true)}>
          Забронювати
        </Button>
      </div>

      <BookingDialog open={dialogOpen} onOpenChange={setDialogOpen} summary={summary} onConfirm={confirm} />
    </section>
  );
}
