import type { QueryClient, QueryKey } from '@tanstack/react-query';

/** Infinite queries are keyed ['infinite', '/api/bookings/me', params]. */
export const isMyBookingsQuery = (key: QueryKey) => key.includes('/api/bookings/me');

/** Admin list of all bookings: ['infinite', '/api/bookings', params]. */
export const isAllBookingsQuery = (key: QueryKey) => key.includes('/api/bookings');

/** Orval keys queries by URL: ['/api/resources/<id>/availability', params]. */
export function invalidateAvailability(queryClient: QueryClient, resourceId: string): Promise<void> {
  return queryClient.invalidateQueries({
    predicate: (q) => q.queryKey[0] === `/api/resources/${resourceId}/availability`,
  });
}

export function invalidateMyBookings(queryClient: QueryClient): Promise<void> {
  return queryClient.invalidateQueries({
    predicate: (q) => isMyBookingsQuery(q.queryKey),
  });
}

/** Every resource list / resource (orval keys start with the URL). */
export function invalidateResources(queryClient: QueryClient): Promise<void> {
  return queryClient.invalidateQueries({
    predicate: (q) => q.queryKey.some((k) => typeof k === 'string' && k.startsWith('/api/resources')),
  });
}

/** Admin bookings table and the user lists. */
export function invalidateAllBookings(queryClient: QueryClient): Promise<void> {
  return queryClient.invalidateQueries({ predicate: (q) => isAllBookingsQuery(q.queryKey) || isMyBookingsQuery(q.queryKey) });
}
