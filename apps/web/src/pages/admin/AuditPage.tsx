import { useAuditListInfinite } from '@/api/generated/audit/audit';
import type { AuditListEntity, AuditLogDto } from '@/api/generated/model';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useInfiniteScroll } from '@/hooks/useInfiniteScroll';
import { useSearchParamState } from '@/hooks/useSearchParamState';
import { useUserTimeZone } from '@/hooks/useTimeZones';
import { errorMessage } from '@/lib/errors';
import { formatInZone } from '@/lib/time';

export const AUDIT_ACTION_LABEL: Record<string, string> = {
  'booking.created': 'Бронювання створено',
  'booking.cancelled': 'Бронювання скасовано',
  'booking.rescheduled': 'Бронювання перенесено',
  'resource.created': 'Ресурс створено',
  'resource.updated': 'Ресурс змінено',
  'resource.deactivated': 'Ресурс деактивовано',
  'resource.activated': 'Ресурс активовано',
};

const ENTITY_LABEL: Record<string, string> = { booking: 'Бронювання', resource: 'Ресурс', user: 'Користувач' };

/** Compact one-line view of the payload: `key: value` pairs, nested objects as JSON. */
function payloadSummary(payload: AuditLogDto['payload']): string {
  return Object.entries(payload)
    .map(([k, v]) => `${k}: ${typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v)}`)
    .join(' · ');
}

export function AuditPage() {
  const userTz = useUserTimeZone();
  const [entity, setEntity] = useSearchParamState<AuditListEntity | ''>('entity', '');
  const [action, setAction] = useSearchParamState('action');
  const query = useAuditListInfinite(
    { limit: 30, ...(entity && { entity }), ...(action && { action }) },
    { query: { initialPageParam: undefined, getNextPageParam: (last) => last.nextCursor ?? undefined } },
  );
  const items = query.data?.pages.flatMap((p) => p.items) ?? [];
  const sentinel = useInfiniteScroll(() => void query.fetchNextPage(), query.hasNextPage && !query.isFetchingNextPage);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="a-entity">Обʼєкт</Label>
          <NativeSelect id="a-entity" className="w-44" value={entity} onChange={(e) => setEntity(e.target.value as AuditListEntity | '')}>
            <option value="">Усі</option>
            <option value="booking">Бронювання</option>
            <option value="resource">Ресурси</option>
          </NativeSelect>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="a-action">Дія</Label>
          <NativeSelect id="a-action" className="w-56" value={action} onChange={(e) => setAction(e.target.value)}>
            <option value="">Усі дії</option>
            {Object.entries(AUDIT_ACTION_LABEL).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </NativeSelect>
        </div>
        {(entity || action) && (
          <Button
            variant="outline"
            onClick={() => {
              setEntity('');
              setAction('');
            }}
          >
            Скинути
          </Button>
        )}
      </div>

      {query.isError && (
        <Alert variant="destructive">
          <AlertDescription>{errorMessage(query.error)}</AlertDescription>
        </Alert>
      )}

      <Table data-testid="audit-log">
        <TableHeader>
          <TableRow>
            <TableHead className="w-40">Коли</TableHead>
            <TableHead>Хто</TableHead>
            <TableHead>Дія</TableHead>
            <TableHead>Деталі</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((a) => (
            <TableRow key={a.id} data-testid="audit-row">
              <TableCell className="tabular-nums">{formatInZone(a.createdAt, userTz, 'd MMM yyyy, HH:mm:ss')}</TableCell>
              <TableCell>{a.actor?.email ?? <span className="text-muted-foreground">система</span>}</TableCell>
              <TableCell>
                {AUDIT_ACTION_LABEL[a.action] ?? a.action}
                <span className="block text-xs text-muted-foreground">
                  {ENTITY_LABEL[a.entity] ?? a.entity} {a.entityId.slice(0, 8)}
                </span>
              </TableCell>
              <TableCell className="max-w-md truncate text-xs text-muted-foreground" title={JSON.stringify(a.payload, null, 2)}>
                {payloadSummary(a.payload)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {(query.isPending || query.isFetchingNextPage) && <Skeleton className="h-24 w-full" />}
      {query.isSuccess && items.length === 0 && <p className="py-8 text-center text-muted-foreground">Записів немає</p>}
      <div ref={sentinel} aria-hidden />
    </div>
  );
}
