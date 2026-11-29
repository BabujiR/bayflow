import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router';

import { jobCardsApi, remindersApi } from '@/api/endpoints';
import type { JobCard, Recommendation } from '@/api/types';
import { useAuth } from '@/auth/auth-context';
import { PageHeader } from '@/components/common/PageHeader';
import { QueryState } from '@/components/common/QueryState';
import { ApprovalBadge, JobCardStatusBadge, SeverityBadge } from '@/components/common/StatusBadge';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useCannedJobs } from '@/features/cannedjobs/canned-jobs';
import { CannedWorkDialog } from '@/features/cannedjobs/CannedWorkDialog';
import { BookingHistoryDialog } from '@/features/appointments/BookingHistoryDialog';
import { EstimateLinkCard } from '@/features/estimates/EstimateLinkCard';
import { EstimateVisitCard } from '@/features/estimates/EstimateVisitCard';
import { JobCardInvoiceAction } from '@/features/invoices/JobCardInvoice';
import { useLocationLookup } from '@/features/locations/use-locations';
import { formatDateTime, formatMileage, formatMoney } from '@/lib/format';
import { useAction } from '@/lib/use-action';

import { AssignmentPanel } from './Assignment';
import { FindingForm, RecommendationForm, WorkForms } from './JobCardForms';
import { JobCardTimeline } from './JobCardTimeline';

/**
 * One job card, shared by every role. Each role sees only the actions it may take:
 * mechanics and advisors record findings, advisors recommend work and submit it, customers
 * (or advisors on their behalf) decide, mechanics do the work, and either completes it.
 */
export function JobCardDetailPage() {
  const { id = '' } = useParams();
  const query = useQuery({ queryKey: ['job-card', id], queryFn: () => jobCardsApi.get(id) });
  return <QueryState query={query}>{(card) => <JobCardView card={card} />}</QueryState>;
}

function useJobCardAction<V>(id: string, action: (variables: V) => Promise<JobCard>, success: string) {
  const queryClient = useQueryClient();
  return useAction(action, {
    success,
    invalidate: [['job-cards']],
    onSuccess: (card) => queryClient.setQueryData(['job-card', id], card),
  });
}

function JobCardView({ card }: { card: JobCard }) {
  const { hasRole, user } = useAuth();
  const advisor = hasRole('SERVICE_ADVISOR');
  const mechanic = hasRole('MECHANIC');
  // An assigned job is worked on only by its mechanic (the desk always may).
  const othersJob = mechanic && !advisor && !!card.assignedTo && card.assignedTo !== user?.id;
  const canWork = mechanic && !othersJob;
  const customer = hasRole('CUSTOMER');
  const admin = hasRole('ADMIN');
  const { status } = card;
  // A quick estimate before its visit: priced and approved now, worked on after check-in.
  const awaitingVisit = card.arrivedAt === null;
  const inspecting = status === 'OPEN' || status === 'INSPECTED';
  const approved = card.recommendations.filter((r) => r.approvalStatus === 'APPROVED');
  const workPhase = ['APPROVED', 'PARTIALLY_APPROVED', 'IN_PROGRESS', 'COMPLETED'].includes(status);
  const money = (amount?: number | null) => formatMoney(amount, card.currency);
  // Times on the card are its location's.
  const locations = useLocationLookup();
  const zone = locations.zoneOf(card.locationId);

  const addFinding = useJobCardAction(
    card.id,
    (v: Parameters<typeof jobCardsApi.addFinding>[1]) => jobCardsApi.addFinding(card.id, v),
    'Finding recorded',
  );
  const addRecommendation = useJobCardAction(
    card.id,
    (v: Parameters<typeof jobCardsApi.addRecommendation>[1]) => jobCardsApi.addRecommendation(card.id, v),
    'Recommendation added',
  );
  const submit = useJobCardAction(
    card.id,
    () => jobCardsApi.submit(card.id),
    'Sent to the customer for approval (with an e-mailed link when they have an address)',
  );
  const decide = useJobCardAction(
    card.id,
    ({ itemId, decision }: { itemId: string; decision: 'approve' | 'decline' }) =>
      jobCardsApi.decide(card.id, itemId, decision),
    'Decision recorded',
  );
  const start = useJobCardAction(card.id, () => jobCardsApi.start(card.id), 'Work started');
  const logWork = useJobCardAction(
    card.id,
    (v: Parameters<typeof jobCardsApi.logWork>[1]) => jobCardsApi.logWork(card.id, v),
    'Work logged',
  );
  const addPart = useJobCardAction(
    card.id,
    (v: Parameters<typeof jobCardsApi.addPart>[1]) => jobCardsApi.addPart(card.id, v),
    'Part added',
  );
  const addLabour = useJobCardAction(
    card.id,
    (v: Parameters<typeof jobCardsApi.addLabour>[1]) => jobCardsApi.addLabour(card.id, v),
    'Labour added',
  );
  const complete = useJobCardAction(
    card.id,
    () => jobCardsApi.complete(card.id),
    'Job completed and added to the service history',
  );

  const canComplete =
    !awaitingVisit && (advisor || canWork) && (status === 'IN_PROGRESS' || status === 'DECLINED');
  // Canned jobs to start a recommendation from, while the advisor can still recommend.
  const cannedJobs = useCannedJobs(card.locationId, advisor && inspecting);
  // Maintenance due on this vehicle (by date, or by the odometer at check-in).
  const dueServices = useQuery({
    queryKey: ['service-due', 'vehicle', card.vehicleId, card.mileage],
    queryFn: () => remindersApi.forVehicle(card.vehicleId, card.mileage),
    enabled: advisor && inspecting && Boolean(card.vehicleId),
  });
  const queryClient = useQueryClient();
  const [cannedWorkFor, setCannedWorkFor] = useState<Recommendation | null>(null);

  return (
    <div className="grid gap-6">
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-3">
            Job card · {card.registration} <JobCardStatusBadge status={status} />
          </span>
        }
        description={`${locations.hasSeveral ? `${locations.nameOf(card.locationId)} · ` : ''}${card.customerName} · VIN ${card.vin} · ${formatMileage(card.mileage)} ${awaitingVisit ? 'on file' : 'at check-in'}`}
        actions={
          <>
            {canWork && !awaitingVisit && (status === 'APPROVED' || status === 'PARTIALLY_APPROVED') && (
              <Button disabled={start.isPending} onClick={() => start.mutate(undefined)}>
                Start work
              </Button>
            )}
            {canComplete && (
              <Button disabled={complete.isPending} onClick={() => complete.mutate(undefined)}>
                Complete job
              </Button>
            )}
            {!mechanic && (
              <Button asChild variant="outline">
                <Link to={`/vehicles/${card.vehicleId}`}>Vehicle history</Link>
              </Button>
            )}
            {(advisor || admin) && (
              <BookingHistoryDialog appointmentId={card.appointmentId} zone={zone} label="Booking history" />
            )}
            {status === 'COMPLETED' && !mechanic && <JobCardInvoiceAction jobCardId={card.id} />}
          </>
        }
      />
      {awaitingVisit && (advisor || admin) && <EstimateVisitCard card={card} zone={zone} />}
      {!customer && (!awaitingVisit || advisor || admin) && <AssignmentPanel card={card} zone={zone} />}

      <Card>
        <CardContent className="pt-6">
          <JobCardTimeline card={card} zone={zone} />
        </CardContent>
      </Card>

      {customer && status === 'AWAITING_APPROVAL' && (
        <Alert variant="info">
          Please approve or decline each recommended item below. Work starts once you've decided on all of
          them.
        </Alert>
      )}

      {/* ---- Inspection findings ---- */}
      <Card>
        <CardHeader>
          <CardTitle>Inspection findings</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4">
          {card.findings.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing recorded yet.</p>
          ) : (
            <ul className="grid gap-2">
              {card.findings.map((f) => (
                <li key={f.id} className="flex flex-wrap items-center gap-2 text-sm">
                  <SeverityBadge severity={f.severity} />
                  <span>{f.description}</span>
                  <span className="text-xs text-muted-foreground">
                    — {f.recordedBy}, {formatDateTime(f.createdAt, zone)}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {(advisor || canWork) && inspecting && <FindingForm onSubmit={(v) => addFinding.mutateAsync(v)} />}
        </CardContent>
      </Card>

      {/* ---- Recommendations and approval ---- */}
      <Card>
        <CardHeader>
          <CardTitle>Recommended work</CardTitle>
          <CardDescription>
            Estimates are parts plus labour at {money(card.labourRate)} per hour.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {card.recommendations.length === 0 ? (
            <p className="text-sm text-muted-foreground">No work recommended.</p>
          ) : (
            <ul className="grid gap-3">
              {card.recommendations.map((item) => (
                <RecommendationRow
                  key={item.id}
                  item={item}
                  money={money}
                  canDecide={
                    (customer || advisor) &&
                    status === 'AWAITING_APPROVAL' &&
                    item.approvalStatus === 'PENDING'
                  }
                  deciding={decide.isPending}
                  onDecide={(decision) => decide.mutate({ itemId: item.id, decision })}
                />
              ))}
            </ul>
          )}
          <div className="flex flex-wrap justify-end gap-6 border-t pt-3 text-sm">
            <span>
              Estimated total <strong>{money(card.estimatedTotal)}</strong>
            </span>
            <span>
              Approved <strong>{money(card.approvedEstimate)}</strong>
            </span>
          </div>
          {advisor && inspecting && (
            <RecommendationForm
              labourRate={card.labourRate}
              currency={card.currency}
              cannedJobs={cannedJobs.data ?? []}
              dueServices={(dueServices.data ?? []).filter(
                (service) => !card.recommendations.some((r) => r.description === service.name),
              )}
              onSubmit={(v) => addRecommendation.mutateAsync(v)}
            />
          )}
          {advisor && status === 'INSPECTED' && (
            <div className="flex flex-wrap items-center gap-3">
              <Button disabled={submit.isPending} onClick={() => submit.mutate(undefined)}>
                {card.recommendations.length === 0
                  ? 'Finish inspection (no work needed)'
                  : 'Send to customer for approval'}
              </Button>
              <span className="text-sm text-muted-foreground">
                Findings and recommendations can't be changed after this.
              </span>
            </div>
          )}
        </CardContent>
      </Card>

      {advisor && <EstimateLinkCard jobCardId={card.id} status={status} zone={zone} />}

      {/* ---- Work ---- */}
      {workPhase && (
        <Card>
          <CardHeader>
            <CardTitle>Work</CardTitle>
            <CardDescription>
              {status === 'IN_PROGRESS'
                ? 'Log the work done for every approved item before completing the job.'
                : status === 'COMPLETED'
                  ? approved.length === 0
                    ? 'Inspection only: no work was approved.'
                    : 'The work carried out.'
                  : 'Work starts when a mechanic picks up the job.'}
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-6">
            {approved.map((item) => (
              <WorkSummary
                key={item.id}
                card={card}
                item={item}
                money={money}
                onCannedWork={
                  canWork && status === 'IN_PROGRESS' && item.cannedJobId
                    ? () => setCannedWorkFor(item)
                    : undefined
                }
              />
            ))}
            {cannedWorkFor && (
              <CannedWorkDialog
                card={card}
                item={cannedWorkFor}
                onClose={() => setCannedWorkFor(null)}
                onSaved={(saved) => queryClient.setQueryData(['job-card', card.id], saved)}
              />
            )}
            {canWork && status === 'IN_PROGRESS' && (
              <WorkForms
                items={approved}
                labourRate={card.labourRate}
                currency={card.currency}
                onWork={(v) => logWork.mutateAsync(v)}
                onPart={(v) => addPart.mutateAsync(v)}
                onLabour={(v) => addLabour.mutateAsync(v)}
              />
            )}
            {status === 'COMPLETED' && (
              <dl className="grid justify-end gap-1 border-t pt-3 text-sm sm:grid-cols-[auto_8rem]">
                <dt className="text-muted-foreground">Parts</dt>
                <dd className="text-right">{money(card.partsTotal)}</dd>
                <dt className="text-muted-foreground">Labour</dt>
                <dd className="text-right">{money(card.labourTotal)}</dd>
                <dt className="font-semibold">Total</dt>
                <dd className="text-right font-semibold">{money(card.grandTotal)}</dd>
              </dl>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function RecommendationRow({
  item,
  money,
  canDecide,
  deciding,
  onDecide,
}: {
  item: Recommendation;
  money: (amount?: number | null) => string;
  canDecide: boolean;
  deciding: boolean;
  onDecide: (decision: 'approve' | 'decline') => void;
}) {
  return (
    <li className="grid gap-2 rounded-lg border p-4 sm:grid-cols-[1fr_auto] sm:items-center">
      <div className="grid gap-1">
        <span className="font-medium">{item.description}</span>
        <span className="text-sm text-muted-foreground">
          Parts {money(item.estimatedPartsCost)} · Labour {item.estimatedLabourHours} h (
          {money(item.estimatedLabourCost)}) ·{' '}
          <strong className="text-foreground">{money(item.estimatedTotal)}</strong>
        </span>
        <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <ApprovalBadge status={item.approvalStatus} />
          {item.decidedBy && <span>by {item.decidedBy}</span>}
        </span>
      </div>
      {canDecide && (
        <div className="flex gap-2">
          <Button
            size="sm"
            disabled={deciding}
            onClick={() => onDecide('approve')}
            aria-label={`Approve ${item.description}`}
          >
            Approve
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={deciding}
            onClick={() => onDecide('decline')}
            aria-label={`Decline ${item.description}`}
          >
            Decline
          </Button>
        </div>
      )}
    </li>
  );
}

function WorkSummary({
  card,
  item,
  money,
  onCannedWork,
}: {
  card: JobCard;
  item: Recommendation;
  money: (amount?: number | null) => string;
  /** Set when the mechanic can add the item's canned job's usual parts and labour. */
  onCannedWork?: () => void;
}) {
  const logs = card.workLogs.filter((w) => w.recommendationId === item.id);
  const parts = card.parts.filter((p) => p.recommendationId === item.id);
  const labour = card.labour.filter((l) => l.recommendationId === item.id);
  return (
    <section aria-label={item.description} className="grid gap-2 rounded-lg border p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">{item.description}</h3>
        {onCannedWork && (
          <Button size="sm" variant="outline" onClick={onCannedWork}>
            Add usual parts &amp; labour
          </Button>
        )}
      </div>
      {logs.length === 0 && parts.length === 0 && labour.length === 0 ? (
        <p className="text-muted-foreground">Nothing logged yet.</p>
      ) : (
        <ul className="grid gap-1">
          {logs.map((w) => (
            <li key={w.id}>
              ✔ {w.description} <span className="text-muted-foreground">— {w.mechanic}</span>
            </li>
          ))}
          {parts.map((p) => (
            <li key={p.id}>
              {p.quantity} × {p.name} ({p.partNumber}){' '}
              <span className="text-muted-foreground">— {money(p.lineTotal)}</span>
            </li>
          ))}
          {labour.map((l) => (
            <li key={l.id}>
              {l.hours} h by {l.mechanic} <span className="text-muted-foreground">— {money(l.cost)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
