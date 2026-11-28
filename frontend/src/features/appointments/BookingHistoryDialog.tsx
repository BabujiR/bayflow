import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { appointmentsApi } from '@/api/endpoints';
import type { BookingHistoryEntry, BookingHistoryType } from '@/api/types';
import { QueryState } from '@/components/common/QueryState';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTrigger } from '@/components/ui/dialog';
import { formatDateTime, formatMileage } from '@/lib/format';

export const HISTORY_LABELS: Record<BookingHistoryType, string> = {
  BOOKED: 'Booked',
  BOOKED_ONLINE: 'Booked online',
  ESTIMATE_STARTED: 'Estimate started',
  SCHEDULED: 'Visit booked',
  CONFIRMED: 'Confirmed',
  RESCHEDULED: 'Moved',
  RESCHEDULED_BY_LINK: 'Moved by the customer',
  ARRIVED: 'Arrived',
  CHECKED_IN: 'Checked in',
  JOB_CARD_OPENED: 'Job card opened',
  NO_SHOW: 'No-show',
  CANCELLED: 'Cancelled',
  CANCELLED_BY_LINK: 'Cancelled by the customer',
  CLAIMED: "Added to the customer's account",
};

function who(e: BookingHistoryEntry): string {
  if (e.actor) {
    return e.actor;
  }
  if (e.reconstructed) {
    return e.actorKind === 'CUSTOMER' ? 'Customer' : e.actorKind === 'LINK' ? 'Customer (private link)' : '';
  }
  return 'Unknown';
}

/** "Nov 30, 9:00 AM → Dec 2, 2:00 PM · 90 min · 40,250 mi · “Fixed it myself”" */
function details(e: BookingHistoryEntry, zone?: string): string {
  const parts: string[] = [];
  if (e.from && e.to) {
    parts.push(`${formatDateTime(e.from, zone)} → ${formatDateTime(e.to, zone)}`);
  } else if (e.to) {
    parts.push(`For ${formatDateTime(e.to, zone)}`);
  }
  if (e.minutes) {
    parts.push(`${e.minutes} min`);
  }
  if (e.mileage !== null) {
    parts.push(formatMileage(e.mileage));
  }
  if (e.note) {
    parts.push(`“${e.note}”`);
  }
  return parts.join(' · ');
}

/** Staff: a booking's history (every change, who made it and how), in a dialog. */
export function BookingHistoryDialog({
  appointmentId,
  zone,
  label = 'History',
}: {
  appointmentId: string;
  zone?: string;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const history = useQuery({
    queryKey: ['appointment', appointmentId, 'history'],
    queryFn: () => appointmentsApi.history(appointmentId),
    enabled: open,
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="ghost">
          {label}
        </Button>
      </DialogTrigger>
      <DialogContent title="Booking history" description="Every change to this booking, who made it and how.">
        <QueryState query={history}>
          {(entries) => (
            <ol className="grid gap-3" aria-label="Booking history">
              {entries.map((e, i) => (
                <li key={i} className="grid gap-0.5 border-l-2 border-muted pl-3 text-sm">
                  <span>
                    <span className="font-medium">{HISTORY_LABELS[e.type]}</span>
                    <span className="text-muted-foreground"> · {formatDateTime(e.at, zone)}</span>
                    {who(e) && <span className="text-muted-foreground"> · {who(e)}</span>}
                  </span>
                  {details(e, zone) && <span className="text-muted-foreground">{details(e, zone)}</span>}
                </li>
              ))}
              {entries.some((e) => e.reconstructed) && (
                <li className="text-xs text-muted-foreground">
                  This booking was made before full history was kept: the steps come from its dates, without
                  names.
                </li>
              )}
            </ol>
          )}
        </QueryState>
      </DialogContent>
    </Dialog>
  );
}
