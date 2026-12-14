import { useMemo, useState } from 'react';
import type { BookingDto, SlotDto } from '@/api/generated/model';
import { useResourcesAvailability } from '@/api/generated/resources/resources';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { MAX_SLOTS } from '@/lib/slot-selection';
import { formatDuration, formatInZone, shiftDate, todayInZone } from '@/lib/time';

const selectClass =
  'h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none';

/** Slot usable for the move: free, or currently taken by this very booking. */
const usable = (s: SlotDto, bookingId: string) => s.status === 'FREE' || s.bookingId === bookingId;

export function RescheduleDialog({
  booking,
  onClose,
  onConfirm,
}: {
  booking: BookingDto;
  onClose: () => void;
  onConfirm: (startAt: string, endAt: string) => void;
}) {
  const tz = booking.resource?.timezone ?? 'UTC';
  const today = todayInZone(tz);
  const currentMinutes = (Date.parse(booking.endAt) - Date.parse(booking.startAt)) / 60_000;
  const [date, setDate] = useState(() => formatInZone(booking.startAt, tz, 'yyyy-MM-dd'));
  const [start, setStart] = useState<string>('');
  const [minutes, setMinutes] = useState(currentMinutes);

  const availability = useResourcesAvailability(booking.resourceId, { date });
  const slots = availability.data?.slots ?? [];

  /** For every possible start: the longest stretch of usable consecutive slots from it. */
  const starts = useMemo(
    () =>
      slots
        .map((s, i) => {
          if (s.status !== 'FREE' && s.bookingId !== booking.id) return null;
          if (s.status === 'PAST' || s.status === 'TOO_FAR') return null;
          let n = 0;
          while (n < MAX_SLOTS && slots[i + n] && usable(slots[i + n], booking.id)) n++;
          return { slot: s, maxMinutes: n * 15 };
        })
        .filter((x): x is { slot: SlotDto; maxMinutes: number } => x !== null),
    [slots, booking.id],
  );
  const chosen = starts.find((s) => s.slot.startAt === start);
  const durations = Array.from({ length: (chosen?.maxMinutes ?? 0) / 15 }, (_, i) => (i + 1) * 15);
  const valid = chosen && minutes <= chosen.maxMinutes;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Перенести «{booking.title}»</DialogTitle>
          <DialogDescription>
            {booking.resource?.name} · час за поясом {tz}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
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
              <select id="rs-start" className={selectClass} value={start} onChange={(e) => setStart(e.target.value)} disabled={availability.isPending}>
                <option value="">{availability.isPending ? 'Завантаження…' : starts.length ? 'Оберіть час' : 'Немає вільного часу'}</option>
                {starts.map(({ slot }) => (
                  <option key={slot.startAt} value={slot.startAt}>
                    {slot.local}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="rs-duration">Тривалість</Label>
              <select id="rs-duration" className={selectClass} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} disabled={!chosen}>
                {(chosen ? durations : [minutes]).map((m) => (
                  <option key={m} value={m}>
                    {formatDuration(m)}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {chosen && minutes > chosen.maxMinutes && (
            <p className="text-sm text-destructive">З цього часу вільно лише {formatDuration(chosen.maxMinutes)}</p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Скасувати
          </Button>
          <Button
            disabled={!valid}
            onClick={() => chosen && onConfirm(chosen.slot.startAt, new Date(Date.parse(chosen.slot.startAt) + minutes * 60_000).toISOString())}
          >
            Перенести
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
