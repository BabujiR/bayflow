import { useQueries, useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';

import { appointmentsApi, invoicesApi, jobCardsApi, remindersApi } from '@/api/endpoints';
import type { Appointment, InvoiceSummary, JobCardStatus, JobCardSummary } from '@/api/types';
import { useAuth } from '@/auth/auth-context';
import { JobCardStatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ArrowRightIcon } from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { AppointmentActions } from '@/features/appointments/AppointmentActions';
import { useMyLocations, usePreferredLocation } from '@/features/locations/use-locations';
import { formatTime, SERVICE_TYPE_LABELS, todayIso } from '@/lib/format';

/** Everything on the dashboard is fetched again this often. */
const REFRESH = 60_000;
/** Vehicles due for a service within this many days. */
export const DUE_SOON_DAYS = 14;
const ATTENTION_SHOWN = 8;
const ARRIVALS_SHOWN = 5;

/** The job card lists the dashboard counts and lists from. */
const CARD_STATUSES = [
  'AWAITING_APPROVAL',
  'INSPECTED',
  'APPROVED',
  'PARTIALLY_APPROVED',
  'IN_PROGRESS',
] as const;
type CardStatus = (typeof CARD_STATUSES)[number];

/**
 * The service advisor's day at a glance: counts that open the right list, the next arrivals with
 * their actions, what is waiting on the desk, and what is on the workshop floor. Today and the
 * arrivals are the current location's; job cards and invoices are those of every location the
 * advisor works at. `compact`: for owners and managers, whose own dashboard follows (no greeting).
 */
export function AdvisorDashboard({ compact = false }: { compact?: boolean }) {
  const { user, hasRole } = useAuth();
  const mine = useMyLocations();
  const location = usePreferredLocation();
  const zone = location?.timeZone;
  const now = new Date();
  const date = todayIso(now, zone);
  const several = mine.length > 1;

  // The same request as Today's board, so the two share what they fetched.
  const filters = { date, size: 100, ...(several && location ? { locationId: location.id } : {}) };
  const today = useQuery({
    queryKey: ['appointments', filters],
    queryFn: () => appointmentsApi.list(filters),
    refetchInterval: REFRESH,
  });
  const cards = useQueries({
    queries: CARD_STATUSES.map((status) => ({
      queryKey: ['job-cards', { status, size: 50 }],
      queryFn: () => jobCardsApi.list({ status, size: 50 }),
      refetchInterval: REFRESH,
    })),
  });
  const unpaid = useQuery({
    queryKey: ['invoices', { status: 'UNPAID', size: 1 }],
    queryFn: () => invoicesApi.list({ status: 'UNPAID', size: 1 }),
    refetchInterval: REFRESH,
  });
  const drafts = useQuery({
    queryKey: ['invoices', { status: 'DRAFT', size: 20 }],
    queryFn: () => invoicesApi.list({ status: 'DRAFT', size: 20 }),
    refetchInterval: REFRESH,
  });
  const due = useQuery({
    queryKey: ['service-due', DUE_SOON_DAYS, several ? location?.id : undefined],
    queryFn: () => remindersApi.dueSoon(DUE_SOON_DAYS, several ? location?.id : undefined),
    refetchInterval: REFRESH,
  });

  const byStatus = Object.fromEntries(CARD_STATUSES.map((status, i) => [status, cards[i]?.data])) as Partial<
    Record<CardStatus, { content: JobCardSummary[]; totalElements: number }>
  >;
  const total = (...statuses: CardStatus[]) =>
    statuses.every((s) => byStatus[s])
      ? statuses.reduce((n, s) => n + byStatus[s]!.totalElements, 0)
      : undefined;
  const list = (...statuses: CardStatus[]) => statuses.flatMap((s) => byStatus[s]?.content ?? []);

  const appointments = (today.data?.content ?? []).filter(
    (a) => a.status !== 'CANCELLED' && a.status !== 'NO_SHOW',
  );
  const toArrive = appointments.filter((a) => a.status === 'BOOKED' || a.status === 'CONFIRMED');
  const arrived = appointments.filter((a) => a.status === 'ARRIVED');
  const approved = list('APPROVED', 'PARTIALLY_APPROVED').filter((c) => c.arrivedAt !== null);
  const unassigned = approved.filter((c) => !c.assignedTo);

  return (
    <div className="grid gap-6" data-testid="advisor-dashboard">
      <Header
        compact={compact}
        name={user?.username ?? ''}
        zone={zone}
        place={several ? location?.name : undefined}
      >
        {!compact && hasRole('MECHANIC') && (
          <Button asChild variant="outline">
            <Link to="/my-jobs">My jobs</Link>
          </Button>
        )}
      </Header>

      <section
        aria-label="Today at a glance"
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6"
      >
        <Tile
          to="/board"
          label="Today's appointments"
          value={today.data ? appointments.length : undefined}
          hint={today.data ? `${toArrive.length} still to arrive` : undefined}
        />
        <Tile
          to="/board"
          label="Waiting to check in"
          value={today.data ? arrived.length : undefined}
          hint="Arrived, not checked in"
          urgent={arrived.length > 0}
        />
        <Tile
          to="/job-cards?status=AWAITING_APPROVAL"
          label="Awaiting approval"
          value={total('AWAITING_APPROVAL')}
          hint="Estimates sent, no answer yet"
        />
        <Tile
          to="/job-cards?status=IN_PROGRESS"
          label="In the workshop"
          value={total('APPROVED', 'PARTIALLY_APPROVED', 'IN_PROGRESS')}
          hint="Approved or in progress"
        />
        <Tile
          to="/job-cards?assigned=none"
          label="Unassigned jobs"
          value={byStatus.APPROVED && byStatus.PARTIALLY_APPROVED ? unassigned.length : undefined}
          hint="Approved, no mechanic"
          urgent={unassigned.length > 0}
        />
        <Tile
          to="/invoices?status=UNPAID"
          label="Unpaid invoices"
          value={unpaid.data?.totalElements}
          hint="Issued, not fully paid"
        />
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <NextArrivals appointments={[...arrived, ...toArrive]} zone={zone} loading={today.isPending} />
        <NeedsAttention
          awaiting={list('AWAITING_APPROVAL')}
          inspected={list('INSPECTED')}
          unassigned={unassigned}
          drafts={drafts.data?.content ?? []}
          loading={cards.some((c) => c.isPending) || drafts.isPending}
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <WorkshopFloor
            cards={[...list('IN_PROGRESS'), ...approved]}
            loading={cards.some((c) => c.isPending)}
          />
        </div>
        <Panel title="Due soon" to="/due-soon" link="Due soon">
          <p className="text-sm">
            <span className="text-2xl font-semibold tabular-nums">{due.data ? due.data.length : '…'}</span>{' '}
            <span className="text-muted-foreground">
              {due.data?.length === 1 ? 'vehicle is' : 'vehicles are'} due for a service in the next{' '}
              {DUE_SOON_DAYS} days.
            </span>
          </p>
        </Panel>
      </div>
    </div>
  );
}

function Header({
  compact,
  name,
  zone,
  place,
  children,
}: {
  compact: boolean;
  name: string;
  zone?: string;
  place?: string;
  children?: ReactNode;
}) {
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const now = new Date();
  const day = new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    timeZone: zone,
  }).format(now);
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div>
        {compact ? (
          <h2 className="text-xl font-semibold tracking-tight">Front desk today</h2>
        ) : (
          <h1 className="text-2xl font-bold tracking-tight">
            {greeting(now, zone)}, {name}
          </h1>
        )}
        <p className="text-sm text-muted-foreground">
          {day}
          {place && ` · ${place}`}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <form
          role="search"
          aria-label="Find a customer"
          onSubmit={(e) => {
            e.preventDefault();
            const term = q.trim();
            navigate(term ? `/customers?q=${encodeURIComponent(term)}` : '/customers');
          }}
        >
          <Input
            type="search"
            aria-label="Find a customer"
            placeholder="Find a customer: name, email or phone"
            className="h-9 w-72 max-w-full"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </form>
        <Button asChild>
          <Link to="/appointments/new">Book a service</Link>
        </Button>
        <Button asChild variant="outline">
          <Link to="/estimates/new">Quick estimate</Link>
        </Button>
        {children}
      </div>
    </div>
  );
}

/** "Good morning" (before noon), "Good afternoon" (before 6 pm), else "Good evening", in `zone`. */
export function greeting(now: Date, zone?: string): string {
  const hour = Number(
    new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: zone }).format(now),
  );
  return hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
}

function Tile({
  to,
  label,
  value,
  hint,
  urgent = false,
}: {
  to: string;
  label: string;
  value: number | undefined;
  hint?: string;
  urgent?: boolean;
}) {
  return (
    <Link
      to={to}
      aria-label={`${label}: ${value ?? 'loading'}`}
      className="group block rounded-xl focus-visible:outline-2"
    >
      <Card
        className={`grid h-full gap-1 p-4 transition-colors group-hover:border-primary/50 ${
          urgent ? 'border-primary/60' : ''
        }`}
      >
        <p className="flex items-center justify-between text-sm text-muted-foreground">
          {label}
          <ArrowRightIcon className="size-3.5 transition-transform group-hover:translate-x-0.5" />
        </p>
        <p className="text-2xl font-semibold tabular-nums tracking-tight">{value ?? '…'}</p>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </Card>
    </Link>
  );
}

function Panel({
  title,
  to,
  link,
  children,
}: {
  title: string;
  to?: string;
  link?: string;
  children: ReactNode;
}) {
  const id = `panel-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
  return (
    <Card className="h-full" role="region" aria-labelledby={id}>
      <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
        <CardTitle id={id} className="text-base">
          {title}
        </CardTitle>
        {to && link && (
          <Link to={to} className="text-sm text-primary hover:underline">
            {link}
          </Link>
        )}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

function NextArrivals({
  appointments,
  zone,
  loading,
}: {
  appointments: Appointment[];
  zone?: string;
  loading: boolean;
}) {
  const next = [...appointments]
    .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt))
    .slice(0, ARRIVALS_SHOWN);
  return (
    <Panel title="Next arrivals" to="/board" link="Today's board">
      {loading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : next.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nobody else is expected today.</p>
      ) : (
        <ul className="grid divide-y">
          {next.map((a) => (
            <li key={a.id} className="grid gap-2 py-3 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
                <span className="font-semibold tabular-nums">{formatTime(a.scheduledAt, zone)}</span>
                <span className="font-medium">{a.vehicle.registration ?? 'No plate yet'}</span>
                <Link to={`/customers/${a.customerId}`} className="text-muted-foreground hover:underline">
                  {a.customerName}
                </Link>
                <span className="text-muted-foreground">
                  · {a.bookedOnline && a.serviceName ? a.serviceName : SERVICE_TYPE_LABELS[a.serviceType]}
                </span>
                {a.status === 'ARRIVED' && <span className="text-xs font-medium text-primary">Arrived</span>}
              </div>
              <AppointmentActions appointment={a} />
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

interface Todo {
  key: string;
  to: string;
  what: string;
  who: string;
  since: string;
}

function NeedsAttention({
  awaiting,
  inspected,
  unassigned,
  drafts,
  loading,
}: {
  awaiting: JobCardSummary[];
  inspected: JobCardSummary[];
  unassigned: JobCardSummary[];
  drafts: InvoiceSummary[];
  loading: boolean;
}) {
  const card = (c: JobCardSummary, what: string): Todo => ({
    key: `${what}-${c.id}`,
    to: `/job-cards/${c.id}`,
    what,
    who: `${c.registration} · ${c.customerName}`,
    since: c.updatedAt,
  });
  const todos: Todo[] = [
    ...awaiting.map((c) => card(c, 'Waiting for the customer')),
    ...inspected.map((c) => card(c, 'Write the estimate')),
    ...unassigned.map((c) => card(c, 'Assign a mechanic')),
    ...drafts.map((i) => ({
      key: `invoice-${i.id}`,
      to: `/invoices/${i.id}`,
      what: 'Issue the draft invoice',
      who: [i.registration, i.customerName].filter(Boolean).join(' · '),
      since: i.createdAt,
    })),
  ].sort((a, b) => a.since.localeCompare(b.since));
  const shown = todos.slice(0, ATTENTION_SHOWN);
  return (
    <Panel title="Needs your attention">
      {loading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : todos.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing waiting on you. 🎉</p>
      ) : (
        <>
          <ul className="grid divide-y">
            {shown.map((t) => (
              <li key={t.key}>
                <Link
                  to={t.to}
                  className="flex items-center justify-between gap-3 py-2 text-sm hover:text-primary"
                >
                  <span>
                    <span className="font-medium">{t.what}</span>
                    <span className="text-muted-foreground"> · {t.who}</span>
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">{waited(t.since)}</span>
                </Link>
              </li>
            ))}
          </ul>
          {todos.length > shown.length && (
            <p className="pt-2 text-xs text-muted-foreground">and {todos.length - shown.length} more</p>
          )}
        </>
      )}
    </Panel>
  );
}

/** How long something has waited: "just now", "40 min", "3 h", "2 days". */
export function waited(since: string, now: Date = new Date()): string {
  const minutes = Math.max(0, Math.floor((now.getTime() - new Date(since).getTime()) / 60_000));
  if (!since || Number.isNaN(minutes)) {
    return '';
  }
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  return minutes < 5
    ? 'just now'
    : minutes < 60
      ? `${minutes} min`
      : hours < 24
        ? `${hours} h`
        : days === 1
          ? '1 day'
          : `${days} days`;
}

const FLOOR_ORDER: JobCardStatus[] = ['IN_PROGRESS', 'APPROVED', 'PARTIALLY_APPROVED'];

function WorkshopFloor({ cards, loading }: { cards: JobCardSummary[]; loading: boolean }) {
  const sorted = [...cards].sort(
    (a, b) =>
      FLOOR_ORDER.indexOf(a.status) - FLOOR_ORDER.indexOf(b.status) || a.updatedAt.localeCompare(b.updatedAt),
  );
  return (
    <Panel title="On the workshop floor" to="/job-cards" link="Job cards">
      {loading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : sorted.length === 0 ? (
        <p className="text-sm text-muted-foreground">No cars are being worked on.</p>
      ) : (
        <ul className="grid divide-y">
          {sorted.map((c) => (
            <li key={c.id}>
              <Link
                to={`/job-cards/${c.id}`}
                className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm hover:text-primary"
              >
                <span>
                  <span className="font-medium">{c.registration}</span>
                  <span className="text-muted-foreground"> · {c.customerName}</span>
                </span>
                <span className="flex items-center gap-2">
                  <span className={c.assignedName ? undefined : 'text-muted-foreground'}>
                    {c.assignedName ?? 'Unassigned'}
                  </span>
                  <JobCardStatusBadge status={c.status} />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
