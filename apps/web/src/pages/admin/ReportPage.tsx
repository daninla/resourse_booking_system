import { useReportsUtilization } from '@/api/generated/reports/reports';
import type { ResourceType, UtilizationRowDto } from '@/api/generated/model';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useSearchParamState } from '@/hooks/useSearchParamState';
import { useUserTimeZone } from '@/hooks/useTimeZones';
import { errorMessage } from '@/lib/errors';
import { RESOURCE_TYPE_LABEL } from '@/lib/labels';
import { dayStartIso, shiftDate, todayInZone } from '@/lib/time';

const number = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 1 });

/** Utilization per resource over a period (GET /reports/utilization: raw SQL with CTE + RANK). */
export function ReportPage() {
  const userTz = useUserTimeZone();
  const today = todayInZone(userTz);
  const [from, setFrom] = useSearchParamState('from', shiftDate(today, -30));
  const [to, setTo] = useSearchParamState('to', shiftDate(today, -1));
  const valid = from <= to && shiftDate(from, 366) > to;
  const report = useReportsUtilization(
    { from: dayStartIso(from, userTz), to: dayStartIso(shiftDate(to, 1), userTz) },
    { query: { enabled: valid } },
  );

  const groups = new Map<ResourceType, UtilizationRowDto[]>();
  for (const row of report.data?.items ?? []) groups.set(row.type, [...(groups.get(row.type) ?? []), row]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="r-from">З дати</Label>
          <Input id="r-from" type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="r-to">По дату (включно)</Label>
          <Input id="r-to" type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} />
        </div>
        <p className="max-w-md text-xs text-muted-foreground">
          Межі періоду — за вашим поясом ({userTz}); робочі години кожного ресурсу — за поясом його офісу. Рахуються лише активні
          бронювання і лише та частина, що потрапляє в період.
        </p>
      </div>

      {!valid && (
        <Alert variant="destructive">
          <AlertDescription>Період: від 1 до 366 днів, початок не пізніше кінця</AlertDescription>
        </Alert>
      )}
      {report.isError && (
        <Alert variant="destructive">
          <AlertDescription>{errorMessage(report.error)}</AlertDescription>
        </Alert>
      )}
      {valid && report.isPending && <Skeleton className="h-64 w-full" />}
      {report.isSuccess && report.data.items.length === 0 && <p className="py-8 text-center text-muted-foreground">Ресурсів ще немає</p>}

      {[...groups].map(([type, rows]) => (
        <section key={type} className="space-y-2" data-testid={`report-${type}`}>
          <h2 className="font-medium">{RESOURCE_TYPE_LABEL[type]}</h2>
          <Table className="table-fixed">
            <TableHeader>
              <TableRow>
                <TableHead className="w-16">Ранг</TableHead>
                <TableHead>Ресурс</TableHead>
                <TableHead className="w-28 text-right">Бронювань</TableHead>
                <TableHead className="w-40 text-right">Заброньовано, год</TableHead>
                <TableHead className="w-32 text-right">Робочих, год</TableHead>
                <TableHead className="w-56">Завантаження</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.resourceId} data-testid="report-row">
                  <TableCell className="font-medium tabular-nums">#{r.rankInType}</TableCell>
                  <TableCell>
                    {r.name} {!r.isActive && <Badge variant="outline">деактивований</Badge>}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{r.bookingsCount}</TableCell>
                  <TableCell className="text-right tabular-nums">{number.format(r.bookedHours)}</TableCell>
                  <TableCell className="text-right tabular-nums">{number.format(r.availableHours)}</TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted" aria-hidden>
                        <div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, r.utilizationPct)}%` }} />
                      </div>
                      <span className="w-14 text-right text-sm tabular-nums">{number.format(r.utilizationPct)}%</span>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>
      ))}
    </div>
  );
}
