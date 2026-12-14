import type { SlotDto } from '@/api/generated/model';
import { OPTIMISTIC_BOOKING_ID } from '@/hooks/useBookingMutations';
import type { SlotRange } from '@/lib/slot-selection';
import { formatInZone } from '@/lib/time';
import { cn } from '@/lib/utils';

const STATUS_TEXT: Record<SlotDto['status'], string> = {
  FREE: 'вільно',
  BOOKED: 'зайнято',
  PAST: 'минуло',
  TOO_FAR: 'ще недоступно',
};

/**
 * One button per 15-minute slot, labelled with the user's local time; when the office clock reads
 * differently, its time is shown underneath. Keyed by the UTC start: on a DST fall-back day the
 * same local label appears twice.
 */
export function SlotGrid({
  slots,
  selection,
  onSelect,
  userTimeZone,
}: {
  slots: SlotDto[];
  selection: SlotRange | null;
  onSelect: (index: number) => void;
  userTimeZone: string;
}) {
  if (slots.length === 0) {
    return <p className="py-8 text-center text-muted-foreground">У цей день ресурс не працює</p>;
  }
  return (
    <ol className="grid grid-cols-4 gap-1.5 sm:grid-cols-6 md:grid-cols-8" data-testid="slot-grid">
      {slots.map((slot, i) => {
        const selected = selection !== null && i >= selection.start && i <= selection.end;
        const pending = slot.bookingId === OPTIMISTIC_BOOKING_ID;
        const label = slot.mine ? 'моє бронювання' : STATUS_TEXT[slot.status];
        const time = formatInZone(slot.startAt, userTimeZone, 'HH:mm');
        const office = time === slot.local ? null : slot.local;
        return (
          <li key={slot.startAt}>
            <button
              type="button"
              disabled={slot.status !== 'FREE'}
              onClick={() => onSelect(i)}
              aria-pressed={selected}
              aria-label={`${time}, ${label}${office ? ` (офіс ${office})` : ''}`}
              data-status={slot.status}
              data-mine={slot.mine ? 'true' : undefined}
              className={cn(
                'w-full rounded-md border px-1 py-2 text-sm tabular-nums transition-colors',
                'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                slot.status === 'FREE' && !selected && 'border-emerald-200 bg-emerald-50 text-emerald-900 hover:bg-emerald-100 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-100',
                selected && 'border-primary bg-primary text-primary-foreground',
                slot.status === 'BOOKED' && !slot.mine && 'border-transparent bg-muted text-muted-foreground line-through',
                slot.mine && 'border-sky-300 bg-sky-100 font-medium text-sky-900 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-100',
                pending && 'animate-pulse',
                (slot.status === 'PAST' || slot.status === 'TOO_FAR') && 'border-transparent text-muted-foreground/50',
              )}
            >
              {time}
              {office && <span className="block text-[10px] leading-tight opacity-70">офіс {office}</span>}
            </button>
          </li>
        );
      })}
    </ol>
  );
}

export function SlotLegend() {
  const item = (cls: string, text: string) => (
    <span className="flex items-center gap-1.5">
      <span className={cn('size-3 rounded-sm border', cls)} aria-hidden />
      {text}
    </span>
  );
  return (
    <div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
      {item('border-emerald-200 bg-emerald-50', 'Вільно')}
      {item('border-primary bg-primary', 'Обрано')}
      {item('border-sky-300 bg-sky-100', 'Моє')}
      {item('border-transparent bg-muted', 'Зайнято')}
    </div>
  );
}
