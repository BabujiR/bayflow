import { useQueries, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';

import { jobCardsApi } from '@/api/endpoints';
import { ApiError } from '@/api/errors';
import type { JobCardStatus, JobCardSummary } from '@/api/types';
import { PageHeader } from '@/components/common/PageHeader';
import { JobCardStatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useLocationLookup } from '@/features/locations/use-locations';
import { formatDateTime, formatMileage } from '@/lib/format';
import { useAction } from '@/lib/use-action';

const SECTIONS: { title: string; description: string; statuses: JobCardStatus[] }[] = [
  {
    title: 'In progress',
    description: 'Log work, parts and labour, then complete.',
    statuses: ['IN_PROGRESS'],
  },
  {
    title: 'Ready to start',
    description: 'The customer approved the work.',
    statuses: ['APPROVED', 'PARTIALLY_APPROVED'],
  },
  {
    title: 'Needs inspection',
    description: 'Checked in and waiting for findings.',
    statuses: ['OPEN', 'INSPECTED'],
  },
];

/**
 * A mechanic's work queue: the jobs assigned to them first, then the unassigned ones they may take,
 * each grouped by what needs doing next. Jobs assigned to other mechanics aren't here.
 */
export function MyJobsPage() {
  return (
    <>
      <PageHeader title="My jobs" description="Your jobs first, then the ones nobody has taken yet." />
      <div className="grid gap-10">
        <section aria-labelledby="group-mine" className="grid gap-6">
          <h2 id="group-mine" className="text-xl font-semibold">
            Assigned to me
          </h2>
          {SECTIONS.map((section) => (
            <JobSection key={section.title} {...section} assigned="me" />
          ))}
        </section>
        <section aria-labelledby="group-unassigned" className="grid gap-6">
          <div>
            <h2 id="group-unassigned" className="text-xl font-semibold">
              Unassigned
            </h2>
            <p className="text-sm text-muted-foreground">Free? Take one and it moves to your jobs.</p>
          </div>
          {SECTIONS.map((section) => (
            <JobSection key={section.title} {...section} assigned="none" />
          ))}
        </section>
      </div>
    </>
  );
}

function JobSection({
  title,
  description,
  statuses,
  assigned,
}: {
  title: string;
  description: string;
  statuses: JobCardStatus[];
  assigned: 'me' | 'none';
}) {
  // aria-labelledby takes a space-separated list of ids, so the id must not contain spaces.
  const headingId = `section-${assigned}-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
  const queryClient = useQueryClient();
  const results = useQueries({
    queries: statuses.map((status) => ({
      queryKey: ['job-cards', { status, assigned, size: 50 }],
      queryFn: () => jobCardsApi.list({ status, assigned, size: 50 }),
    })),
  });
  const take = useAction((id: string) => jobCardsApi.take(id), {
    success: (c) => `${c.registration} is yours`,
    invalidate: [['job-cards']],
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'already-assigned') {
        void queryClient.invalidateQueries({ queryKey: ['job-cards'] });
      }
      return false;
    },
  });
  const loading = results.some((r) => r.isPending);
  const locations = useLocationLookup();
  const cards: JobCardSummary[] = results.flatMap((r) => r.data?.content ?? []);

  return (
    <section aria-labelledby={headingId} className="grid gap-3">
      <div>
        <h3 id={headingId} className="text-lg font-semibold">
          {title} <span className="text-muted-foreground">({loading ? '…' : cards.length})</span>
        </h3>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      {loading ? (
        <Skeleton className="h-24" />
      ) : cards.length === 0 ? (
        <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
          Nothing here right now.
        </p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {cards.map((card) => (
            <li key={card.id} className="grid gap-2">
              <Link to={`/job-cards/${card.id}`} className="group block h-full">
                <Card className="h-full transition-colors group-hover:border-primary/50">
                  <CardHeader>
                    <CardTitle className="flex items-center justify-between gap-2">
                      {card.registration}
                      <JobCardStatusBadge status={card.status} />
                    </CardTitle>
                    <CardDescription>
                      {card.customerName} · {formatMileage(card.mileage)}
                      {locations.hasSeveral && <> · {locations.nameOf(card.locationId)}</>}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="text-xs text-muted-foreground">
                    Updated {formatDateTime(card.updatedAt, locations.zoneOf(card.locationId))}
                  </CardContent>
                </Card>
              </Link>
              {assigned === 'none' && (
                <Button
                  size="sm"
                  variant="outline"
                  className="justify-self-start"
                  disabled={take.isPending}
                  aria-label={`Take ${card.registration}`}
                  onClick={() => take.mutate(card.id)}
                >
                  Take it
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
