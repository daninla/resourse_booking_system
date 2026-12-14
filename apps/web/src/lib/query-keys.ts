import type { QueryClient } from '@tanstack/react-query';

/** Orval keys queries by URL: ['/api/resources/<id>/availability', params]. */
export function invalidateAvailability(queryClient: QueryClient, resourceId: string): Promise<void> {
  return queryClient.invalidateQueries({
    predicate: (q) => q.queryKey[0] === `/api/resources/${resourceId}/availability`,
  });
}

export function invalidateMyBookings(queryClient: QueryClient): Promise<void> {
  return queryClient.invalidateQueries({
    // Infinite queries are keyed ['infinite', '/api/bookings/my', params].
    predicate: (q) => q.queryKey.includes('/api/bookings/my'),
  });
}
