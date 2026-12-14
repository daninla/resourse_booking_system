import { Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useResourcesListInfinite } from '@/api/generated/resources/resources';
import type { ResourceType } from '@/api/generated/model';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useDebounced } from '@/hooks/useDebounced';
import { useInfiniteScroll } from '@/hooks/useInfiniteScroll';
import { useSearchParamState } from '@/hooks/useSearchParamState';
import { errorMessage } from '@/lib/errors';
import { RESOURCE_TYPE_LABEL } from '@/lib/labels';

const TYPES: Array<ResourceType | 'ALL'> = ['ALL', 'ROOM', 'DESK', 'EQUIPMENT'];
const PAGE_SIZE = 12;

export function ResourcesPage() {
  // Filters live in the URL (?q=&type=): they survive a reload and can be shared.
  const [search, setSearch] = useSearchParamState('q');
  const [type, setType] = useSearchParamState<ResourceType | 'ALL'>('type', 'ALL');
  const [q, setQ] = useState(search);
  const debounced = useDebounced(q.trim());
  useEffect(() => setSearch(debounced), [debounced, setSearch]);

  const params = { limit: PAGE_SIZE, ...(search && { q: search }), ...(type !== 'ALL' && { type }) };
  const query = useResourcesListInfinite(params, {
    query: { initialPageParam: undefined, getNextPageParam: (last) => last.nextCursor ?? undefined },
  });
  const items = query.data?.pages.flatMap((p) => p.items) ?? [];
  const sentinel = useInfiniteScroll(() => void query.fetchNextPage(), query.hasNextPage && !query.isFetchingNextPage);

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Ресурси</h1>
          <p className="text-sm text-muted-foreground">Оберіть ресурс, щоб побачити вільний час</p>
        </div>
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Пошук за назвою" className="pl-8" aria-label="Пошук за назвою" />
        </div>
      </div>

      <div className="flex flex-wrap gap-2" role="group" aria-label="Тип ресурсу">
        {TYPES.map((t) => (
          <Button key={t} size="sm" variant={type === t ? 'default' : 'outline'} aria-pressed={type === t} onClick={() => setType(t)}>
            {t === 'ALL' ? 'Усі' : RESOURCE_TYPE_LABEL[t]}
          </Button>
        ))}
      </div>

      {query.isError && (
        <Alert variant="destructive">
          <AlertDescription>{errorMessage(query.error)}</AlertDescription>
        </Alert>
      )}

      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" data-testid="resource-list">
        {items.map((r) => (
          <li key={r.id}>
            <Link to={`/resources/${r.id}`} className="block rounded-xl focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
              <Card className="h-full transition-colors hover:bg-muted/50">
                <CardHeader>
                  <div className="flex items-start justify-between gap-2">
                    <CardTitle className="text-base">{r.name}</CardTitle>
                    <Badge variant="secondary">{RESOURCE_TYPE_LABEL[r.type]}</Badge>
                  </div>
                  <CardDescription>
                    {r.workingHours.start}–{r.workingHours.end} · {r.timezone} · місць: {r.capacity}
                  </CardDescription>
                </CardHeader>
              </Card>
            </Link>
          </li>
        ))}
        {(query.isPending || query.isFetchingNextPage) &&
          Array.from({ length: 3 }, (_, i) => (
            <li key={`s${i}`}>
              <Skeleton className="h-24 w-full rounded-xl" />
            </li>
          ))}
      </ul>

      {query.isSuccess && items.length === 0 && (
        <p className="py-12 text-center text-muted-foreground">Нічого не знайдено</p>
      )}
      <div ref={sentinel} aria-hidden />
    </section>
  );
}
