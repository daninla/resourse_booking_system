import { useMemo, useState } from 'react';
import type { BookingDto, ResourceDto, SlotDto } from '@/api/generated/model';
import { useResourcesAvailability, useResourcesList } from '@/api/generated/resources/resources';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { useUserTimeZone } from '@/hooks/useTimeZones';
import { bookingIntervalError } from '@/lib/booking-rules';
import { RESOURCE_TYPE_LABEL } from '@/lib/labels';
import { MAX_SLOTS } from '@/lib/slot-selection';
import { formatDuration, formatInZone, shiftDate, todayInZone } from '@/lib/time';

/** Slot usable for the move: free, or currently taken by this very booking. */
const usable = (s: SlotDto, bookingId: string) => s.status === 'FREE' || s.bookingId === bookingId;

export interface RescheduleTarget {
  resource: Pick<ResourceDto, 'id' | 'name' | 'type' | 'timezone'>;
  startAt: string;
  endAt: string;
}

/** Move a booking to another time and/or resource (the API does it as one atomic UPDATE). */
export function RescheduleDialog({
  booking,
  onClose,
  onConfirm,
}: {
  booking: BookingDto;
  onClose: () => void;
  onConfirm: (target: RescheduleTarget) => void;
}) {
  const userTz = useUserTimeZone();
  const resources = useResourcesList({ limit: 100 });
  const [resourceId, setResourceId] = useState(booking.resourceId);
  const resource: ResourceDto | undefined = resources.data?.items.find((r) => r.id === resourceId);
  const tz = resource?.timezone ?? booking.resource?.timezone ?? 'UTC';
  const today = todayInZone(tz);
  const currentMinutes = (Date.parse(booking.endAt) - Date.parse(booking.startAt)) / 60_000;
  const [date, setDate] = useState(() => formatInZone(booking.startAt, tz, 'yyyy-MM-dd'));
  const [start, setStart] = useState<string>('');
  const [minutes, setMinutes] = useState(currentMinutes);

  const availability = useResourcesAvailability(resourceId, { date });
  const slots = useMemo(() => availability.data?.slots ?? [], [availability.data]);

  /** For every possible start: the longest stretch of usable consecutive slots from it. */
  const starts = useMemo(
    () =>
      slots
        .map((s, i) => {
          if (!usable(s, booking.id)) return null;
          let n = 0;
          while (n < MAX_SLOTS && slots[i + n] && usable(slots[i + n], booking.id)) n++;
          return { slot: s, maxMinutes: n * 15 };
        })
        .filter((x): x is { slot: SlotDto; maxMinutes: number } => x !== null),
    [slots, booking.id],
  );
  const chosen = starts.find((s) => s.slot.startAt === start);
  const durations = Array.from({ length: (chosen?.maxMinutes ?? 0) / 15 }, (_, i) => (i + 1) * 15);
  const endAt = chosen ? new Date(Date.parse(chosen.slot.startAt) + minutes * 60_000).toISOString() : null;
  const ruleError =
    chosen && endAt && resource
      ? minutes > chosen.maxMinutes
        ? `З цього часу вільно лише ${formatDuration(chosen.maxMinutes)}`
        : bookingIntervalError(resource, chosen.slot.startAt, endAt)
      : null;
  const unchanged = resourceId === booking.resourceId && chosen?.slot.startAt === booking.startAt && endAt === booking.endAt;

  const optionLabel = (s: SlotDto) => {
    const mine = formatInZone(s.startAt, userTz, 'HH:mm');
    return mine === s.local ? mine : `${mine} (офіс ${s.local})`;
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Перенести «{booking.title}»</DialogTitle>
          <DialogDescription>Новий час або інший ресурс. Дата — за календарем офісу ({tz}).</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="space-y-2">
            <Label htmlFor="rs-resource">Ресурс</Label>
            <NativeSelect
              id="rs-resource"
              value={resourceId}
              disabled={resources.isPending}
              onChange={(e) => {
                setResourceId(e.target.value);
                setStart('');
              }}
            >
              {!resource && <option value={booking.resourceId}>{booking.resource?.name ?? 'Поточний ресурс'}</option>}
              {resources.data?.items.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} · {RESOURCE_TYPE_LABEL[r.type]}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-2">
            <Label htmlFor="rs-date">Дата</Label>
            <Input
              id="rs-date"
              type="date"
              value={date}
              min={today}
              max={shiftDate(today, 30)}
              onChange={(e) => {
                if (!e.target.value) return;
                setDate(e.target.value);
                setStart('');
              }}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label htmlFor="rs-start">Початок</Label>
              <NativeSelect id="rs-start" value={start} onChange={(e) => setStart(e.target.value)} disabled={availability.isPending}>
                <option value="">{availability.isPending ? 'Завантаження…' : starts.length ? 'Оберіть час' : 'Немає вільного часу'}</option>
                {starts.map(({ slot }) => (
                  <option key={slot.startAt} value={slot.startAt}>
                    {optionLabel(slot)}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="space-y-2">
              <Label htmlFor="rs-duration">Тривалість</Label>
              <NativeSelect id="rs-duration" value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} disabled={!chosen}>
                {(chosen ? durations : [minutes]).map((m) => (
                  <option key={m} value={m}>
                    {formatDuration(m)}
                  </option>
                ))}
              </NativeSelect>
            </div>
          </div>
          {ruleError && (
            <p role="alert" className="text-sm text-destructive">
              {ruleError}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Скасувати
          </Button>
          <Button
            disabled={!chosen || !endAt || !resource || !!ruleError || unchanged}
            onClick={() => chosen && endAt && resource && onConfirm({ resource, startAt: chosen.slot.startAt, endAt })}
          >
            Перенести
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
