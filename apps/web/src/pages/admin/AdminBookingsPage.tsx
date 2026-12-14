import { useMutation, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { bookingsCancel, useBookingsListAllInfinite } from '@/api/generated/bookings/bookings';
import type { BookingDto, BookingPageDto, BookingStatus } from '@/api/generated/model';
import { useResourcesList } from '@/api/generated/resources/resources';
import { useUsersList } from '@/api/generated/users/users';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useDebounced } from '@/hooks/useDebounced';
import { useInfiniteScroll } from '@/hooks/useInfiniteScroll';
import { useSearchParamState } from '@/hooks/useSearchParamState';
import { useUserTimeZone } from '@/hooks/useTimeZones';
import { errorMessage } from '@/lib/errors';
import { BOOKING_STATUS_LABEL } from '@/lib/labels';
import { invalidateAllBookings, invalidateAvailability, isAllBookingsQuery } from '@/lib/query-keys';
import { dayStartIso, formatRange, officeHint, shiftDate } from '@/lib/time';

type Pages = InfiniteData<BookingPageDto, string | undefined>;

/** Admin cancel (any time): optimistic in every cached admin list, rolled back on error. */
function useAdminCancel() {
  const queryClient = useQueryClient();
  const filter = { predicate: (q: { queryKey: readonly unknown[] }) => isAllBookingsQuery(q.queryKey) };
  return useMutation({
    mutationFn: (b: BookingDto) => bookingsCancel(b.id),
    onMutate: async (b) => {
      await queryClient.cancelQueries(filter);
      const snapshot = queryClient.getQueriesData<Pages>(filter);
      queryClient.setQueriesData<Pages>(filter, (old) =>
        old && {
          ...old,
          pages: old.pages.map((p) => ({
            ...p,
            items: p.items.map((x) => (x.id === b.id ? { ...x, status: 'CANCELLED' as const, cancelledAt: new Date().toISOString() } : x)),
          })),
        },
      );
      return { rollback: () => snapshot.forEach(([k, d]) => queryClient.setQueryData(k, d)) };
    },
    onError: (error, _b, ctx) => {
      ctx?.rollback();
      toast.error(errorMessage(error));
    },
    onSuccess: () => toast.success('Бронювання скасовано'),
    onSettled: (_d, _e, b) => Promise.all([invalidateAllBookings(queryClient), invalidateAvailability(queryClient, b.resourceId)]),
  });
}

export function AdminBookingsPage() {
  const userTz = useUserTimeZone();
  // All filters are in the URL: reload / share keeps them.
  const [resourceId, setResourceId] = useSearchParamState('resourceId');
  const [userId, setUserId] = useSearchParamState('userId');
  const [status, setStatus] = useSearchParamState<BookingStatus | ''>('status', '');
  const [from, setFrom] = useSearchParamState('from');
  const [to, setTo] = useSearchParamState('to');
  const [userSearch, setUserSearch] = useState('');
  const userQ = useDebounced(userSearch.trim());

  const resources = useResourcesList({ limit: 100, includeInactive: true });
  const users = useUsersList({ limit: 20, ...(userQ && { q: userQ }) });
  const params = {
    limit: 25,
    ...(resourceId && { resourceId }),
    ...(userId && { userId }),
    ...(status && { status }),
    ...(from && { from: dayStartIso(from, userTz) }),
    ...(to && { to: dayStartIso(shiftDate(to, 1), userTz) }), // inclusive day
  };
  const query = useBookingsListAllInfinite(params, {
    query: { initialPageParam: undefined, getNextPageParam: (last) => last.nextCursor ?? undefined },
  });
  const items = query.data?.pages.flatMap((p) => p.items) ?? [];
  const sentinel = useInfiniteScroll(() => void query.fetchNextPage(), query.hasNextPage && !query.isFetchingNextPage);
  const cancel = useAdminCancel();

  // Keep the selected user visible in the picker even when the search does not match them.
  const [selectedEmail, setSelectedEmail] = useState<string | null>(null);
  useEffect(() => {
    if (!userId) setSelectedEmail(null);
  }, [userId]);
  const userOptions = users.data?.items ?? [];
  const reset = () => {
    for (const set of [setResourceId, setUserId, setFrom, setTo]) set('');
    setStatus('');
    setUserSearch('');
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-3 rounded-xl border p-4 sm:grid-cols-2 lg:grid-cols-3" role="group" aria-label="Фільтри">
        <div className="space-y-1.5">
          <Label htmlFor="f-resource">Ресурс</Label>
          <NativeSelect id="f-resource" value={resourceId} onChange={(e) => setResourceId(e.target.value)}>
            <option value="">Усі ресурси</option>
            {resources.data?.items.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
                {r.isActive ? '' : ' (деактивований)'}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="f-user">Користувач</Label>
          <div className="flex gap-2">
            <Input
              aria-label="Пошук користувача за email"
              placeholder="email…"
              className="w-28"
              value={userSearch}
              onChange={(e) => setUserSearch(e.target.value)}
            />
            <NativeSelect
              id="f-user"
              value={userId}
              onChange={(e) => {
                setUserId(e.target.value);
                setSelectedEmail(e.target.selectedOptions[0]?.text ?? null);
              }}
            >
              <option value="">Усі користувачі</option>
              {userId && !userOptions.some((u) => u.id === userId) && <option value={userId}>{selectedEmail ?? 'Обраний користувач'}</option>}
              {userOptions.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.email}
                </option>
              ))}
            </NativeSelect>
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="f-status">Статус</Label>
          <NativeSelect id="f-status" value={status} onChange={(e) => setStatus(e.target.value as BookingStatus | '')}>
            <option value="">Усі</option>
            <option value="ACTIVE">Активні</option>
            <option value="CANCELLED">Скасовані</option>
          </NativeSelect>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="f-from">З дати</Label>
          <Input id="f-from" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="f-to">По дату (включно)</Label>
          <Input id="f-to" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
        </div>
        <div className="flex items-end">
          <Button variant="outline" onClick={reset}>
            Скинути фільтри
          </Button>
        </div>
      </div>

      {query.isError && (
        <Alert variant="destructive">
          <AlertDescription>{errorMessage(query.error)}</AlertDescription>
        </Alert>
      )}

      <Table data-testid="admin-bookings">
        <TableHeader>
          <TableRow>
            <TableHead>Час ({userTz})</TableHead>
            <TableHead>Ресурс</TableHead>
            <TableHead>Користувач</TableHead>
            <TableHead>Назва</TableHead>
            <TableHead>Статус</TableHead>
            <TableHead className="text-right">Дії</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((b) => {
            const tz = b.resource?.timezone ?? userTz;
            const hint = officeHint(b.startAt, b.endAt, userTz, tz);
            const active = b.status === 'ACTIVE';
            return (
              <TableRow key={b.id} data-testid="admin-booking-row" data-status={b.status} className={active ? '' : 'text-muted-foreground'}>
                <TableCell className="tabular-nums">
                  {formatRange(b.startAt, b.endAt, userTz)}
                  {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
                </TableCell>
                <TableCell>{b.resource?.name}</TableCell>
                <TableCell>{b.user?.email}</TableCell>
                <TableCell className="max-w-48 truncate">{b.title}</TableCell>
                <TableCell>
                  <Badge variant={active ? 'secondary' : 'outline'}>{BOOKING_STATUS_LABEL[b.status]}</Badge>
                </TableCell>
                <TableCell className="text-right">
                  {active && Date.parse(b.endAt) > Date.now() && (
                    <Button size="sm" variant="destructive" onClick={() => cancel.mutate(b)}>
                      Скасувати
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {(query.isPending || query.isFetchingNextPage) && <Skeleton className="h-24 w-full" />}
      {query.isSuccess && items.length === 0 && <p className="py-8 text-center text-muted-foreground">Бронювань за цими фільтрами немає</p>}
      <div ref={sentinel} aria-hidden />
    </div>
  );
}
