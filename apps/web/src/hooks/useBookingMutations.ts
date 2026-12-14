import { useMutation, useQueryClient, type InfiniteData, type QueryKey } from '@tanstack/react-query';
import { toast } from 'sonner';
import { bookingsCancel, bookingsCreate, bookingsReschedule } from '@/api/generated/bookings/bookings';
import type { AvailabilityDto, BookingDto, BookingPageDto, CreateBookingDto } from '@/api/generated/model';
import { getResourcesAvailabilityQueryKey } from '@/api/generated/resources/resources';
import type { RescheduleTarget } from '@/components/RescheduleDialog';
import { errorMessage } from '@/lib/errors';
import { invalidateAvailability, invalidateMyBookings, isMyBookingsQuery } from '@/lib/query-keys';

/** Marks slots of a booking that the server has not confirmed yet. */
export const OPTIMISTIC_BOOKING_ID = 'optimistic';

const overlaps = (a: { startAt: string; endAt: string }, b: { startAt: string; endAt: string }) =>
  Date.parse(a.startAt) < Date.parse(b.endAt) && Date.parse(a.endAt) > Date.parse(b.startAt);

/**
 * Book a range. Optimistic: the slots turn into "mine" at once and roll back if the server says
 * no (e.g. 409 when someone else was faster). The Idempotency-Key is chosen by the caller per
 * booking attempt, so a retried click never books twice.
 */
export function useCreateBooking(resourceId: string, date: string) {
  const queryClient = useQueryClient();
  const key = getResourcesAvailabilityQueryKey(resourceId, { date });

  return useMutation({
    mutationFn: ({ body, idempotencyKey }: { body: CreateBookingDto; idempotencyKey: string }) =>
      bookingsCreate(body, { headers: { 'Idempotency-Key': idempotencyKey } }),
    onMutate: async ({ body }) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<AvailabilityDto>(key);
      queryClient.setQueryData<AvailabilityDto>(key, (old) =>
        old && {
          ...old,
          slots: old.slots.map((s) =>
            overlaps(s, body) ? { ...s, status: 'BOOKED', mine: true, bookingId: OPTIMISTIC_BOOKING_ID } : s,
          ),
        },
      );
      return { previous };
    },
    onError: (error, _vars, ctx) => {
      if (ctx?.previous) queryClient.setQueryData(key, ctx.previous);
      toast.error(errorMessage(error));
    },
    onSuccess: () => toast.success('Заброньовано'),
    onSettled: () => Promise.all([invalidateAvailability(queryClient, resourceId), invalidateMyBookings(queryClient)]),
  });
}

type MyPages = InfiniteData<BookingPageDto, string | undefined>;

/** Applies `update` to the booking in every cached "my bookings" page; returns a rollback. */
function patchMyBookings(
  queryClient: ReturnType<typeof useQueryClient>,
  bookingId: string,
  update: (b: BookingDto) => BookingDto,
): () => void {
  const filter = { predicate: (q: { queryKey: QueryKey }) => isMyBookingsQuery(q.queryKey) };
  const snapshot = queryClient.getQueriesData<MyPages>(filter);
  queryClient.setQueriesData<MyPages>(filter, (old) =>
    old && {
      ...old,
      pages: old.pages.map((p) => ({ ...p, items: p.items.map((b) => (b.id === bookingId ? update(b) : b)) })),
    },
  );
  return () => snapshot.forEach(([k, data]) => queryClient.setQueryData(k, data));
}

export function useCancelBooking() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (booking: BookingDto) => bookingsCancel(booking.id),
    onMutate: async (booking) => {
      await queryClient.cancelQueries({ predicate: (q) => isMyBookingsQuery(q.queryKey) });
      const rollback = patchMyBookings(queryClient, booking.id, (b) => ({ ...b, status: 'CANCELLED', cancelledAt: new Date().toISOString() }));
      return { rollback };
    },
    onError: (error, _booking, ctx) => {
      ctx?.rollback();
      toast.error(errorMessage(error));
    },
    onSuccess: () => toast.success('Бронювання скасовано'),
    onSettled: (_d, _e, booking) =>
      Promise.all([invalidateMyBookings(queryClient), invalidateAvailability(queryClient, booking.resourceId)]),
  });
}

export function useRescheduleBooking() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ booking, target }: { booking: BookingDto; target: RescheduleTarget }) =>
      bookingsReschedule(booking.id, {
        startAt: target.startAt,
        endAt: target.endAt,
        ...(target.resource.id !== booking.resourceId && { resourceId: target.resource.id }),
      }),
    onMutate: async ({ booking, target }) => {
      await queryClient.cancelQueries({ predicate: (q) => isMyBookingsQuery(q.queryKey) });
      const rollback = patchMyBookings(queryClient, booking.id, (b) => ({
        ...b,
        startAt: target.startAt,
        endAt: target.endAt,
        resourceId: target.resource.id,
        resource: target.resource,
      }));
      return { rollback };
    },
    onError: (error, _vars, ctx) => {
      ctx?.rollback();
      toast.error(errorMessage(error));
    },
    onSuccess: () => toast.success('Бронювання перенесено'),
    onSettled: (_d, _e, { booking, target }) =>
      Promise.all([
        invalidateMyBookings(queryClient),
        invalidateAvailability(queryClient, booking.resourceId),
        invalidateAvailability(queryClient, target.resource.id),
      ]),
  });
}
