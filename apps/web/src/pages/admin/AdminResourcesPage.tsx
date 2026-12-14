import { useQueryClient } from '@tanstack/react-query';
import { Plus, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import type { ResourceDto, ResourceType } from '@/api/generated/model';
import { resourcesUpdate, useResourcesListInfinite } from '@/api/generated/resources/resources';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useDebounced } from '@/hooks/useDebounced';
import { useInfiniteScroll } from '@/hooks/useInfiniteScroll';
import { useSearchParamState } from '@/hooks/useSearchParamState';
import { errorMessage } from '@/lib/errors';
import { RESOURCE_TYPE_LABEL } from '@/lib/labels';
import { invalidateAllBookings, invalidateResources } from '@/lib/query-keys';
import { ResourceFormDialog } from './ResourceFormDialog';

export function AdminResourcesPage() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useSearchParamState('q');
  const [type, setType] = useSearchParamState<ResourceType | ''>('type', '');
  const [q, setQ] = useState(search);
  const debounced = useDebounced(q.trim());
  useEffect(() => setSearch(debounced), [debounced, setSearch]);

  const [editing, setEditing] = useState<ResourceDto | 'new' | null>(null);
  const [deactivating, setDeactivating] = useState<ResourceDto | null>(null);
  const [busy, setBusy] = useState(false);

  const query = useResourcesListInfinite(
    { limit: 25, includeInactive: true, ...(search && { q: search }), ...(type && { type }) },
    { query: { initialPageParam: undefined, getNextPageParam: (last) => last.nextCursor ?? undefined } },
  );
  const items = query.data?.pages.flatMap((p) => p.items) ?? [];
  const sentinel = useInfiniteScroll(() => void query.fetchNextPage(), query.hasNextPage && !query.isFetchingNextPage);

  const setActive = async (r: ResourceDto, isActive: boolean) => {
    setBusy(true);
    try {
      await resourcesUpdate(r.id, { isActive });
      toast.success(isActive ? `«${r.name}» знову активний` : `«${r.name}» деактивовано, майбутні бронювання скасовано`);
      await Promise.all([invalidateResources(queryClient), invalidateAllBookings(queryClient)]);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
      setDeactivating(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Пошук за назвою" aria-label="Пошук за назвою" className="pl-8" />
        </div>
        <NativeSelect aria-label="Тип ресурсу" className="w-44" value={type} onChange={(e) => setType(e.target.value as ResourceType | '')}>
          <option value="">Усі типи</option>
          {(['ROOM', 'DESK', 'EQUIPMENT'] as const).map((t) => (
            <option key={t} value={t}>
              {RESOURCE_TYPE_LABEL[t]}
            </option>
          ))}
        </NativeSelect>
        <Button className="ml-auto" onClick={() => setEditing('new')}>
          <Plus aria-hidden /> Новий ресурс
        </Button>
      </div>

      {query.isError && (
        <Alert variant="destructive">
          <AlertDescription>{errorMessage(query.error)}</AlertDescription>
        </Alert>
      )}

      <Table data-testid="admin-resources">
        <TableHeader>
          <TableRow>
            <TableHead>Назва</TableHead>
            <TableHead>Тип</TableHead>
            <TableHead className="text-right">Місць</TableHead>
            <TableHead>Години (пояс офісу)</TableHead>
            <TableHead>Стан</TableHead>
            <TableHead className="text-right">Дії</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((r) => (
            <TableRow key={r.id} data-testid="resource-row" className={r.isActive ? '' : 'text-muted-foreground'}>
              <TableCell className="font-medium">{r.name}</TableCell>
              <TableCell>{RESOURCE_TYPE_LABEL[r.type]}</TableCell>
              <TableCell className="text-right tabular-nums">{r.capacity}</TableCell>
              <TableCell className="tabular-nums">
                {r.workingHours.start}–{r.workingHours.end} <span className="text-xs text-muted-foreground">{r.timezone}</span>
              </TableCell>
              <TableCell>
                <Badge variant={r.isActive ? 'secondary' : 'outline'}>{r.isActive ? 'Активний' : 'Деактивований'}</Badge>
              </TableCell>
              <TableCell className="space-x-2 text-right">
                <Button size="sm" variant="outline" onClick={() => setEditing(r)}>
                  Змінити
                </Button>
                {r.isActive ? (
                  <Button size="sm" variant="destructive" onClick={() => setDeactivating(r)}>
                    Деактивувати
                  </Button>
                ) : (
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => void setActive(r, true)}>
                    Активувати
                  </Button>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {(query.isPending || query.isFetchingNextPage) && <Skeleton className="h-24 w-full" />}
      {query.isSuccess && items.length === 0 && <p className="py-8 text-center text-muted-foreground">Нічого не знайдено</p>}
      <div ref={sentinel} aria-hidden />

      {editing && <ResourceFormDialog resource={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
      {deactivating && (
        <Dialog open onOpenChange={(open) => !open && setDeactivating(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Деактивувати «{deactivating.name}»?</DialogTitle>
              <DialogDescription>
                Ресурс зникне зі списку для користувачів, а всі його бронювання, що ще не почалися, буде скасовано в тій самій
                транзакції. Активувати його можна знову, але скасовані бронювання не відновляться.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setDeactivating(null)}>
                Ні
              </Button>
              <Button variant="destructive" disabled={busy} onClick={() => void setActive(deactivating, false)}>
                Деактивувати
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
