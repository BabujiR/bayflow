import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { jobCardsApi, locationsApi } from '@/api/endpoints';
import { ApiError } from '@/api/errors';
import type { JobCard } from '@/api/types';
import { useAuth } from '@/auth/auth-context';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';
import { formatDateTime } from '@/lib/format';
import { useAction } from '@/lib/use-action';

/** The mechanics who work at a location (desk staff only). */
export function useMechanics(locationId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: ['mechanics', locationId],
    queryFn: () => locationsApi.mechanics(locationId!),
    enabled: enabled && !!locationId,
    staleTime: 60_000,
  });
}

/**
 * Who has the job. The desk assigns, reassigns or unassigns; a mechanic takes an unassigned job
 * or gives back their own.
 */
export function AssignmentPanel({ card, zone }: { card: JobCard; zone?: string }) {
  const { hasRole, user } = useAuth();
  const desk = hasRole('SERVICE_ADVISOR', 'ADMIN');
  const mechanic = hasRole('MECHANIC') && !desk;
  const mine = !!user && card.assignedTo === user.id;
  const workable = card.status !== 'COMPLETED' && card.arrivedAt !== null;
  const mechanics = useMechanics(card.locationId, desk && card.status !== 'COMPLETED');
  const [choice, setChoice] = useState('');
  const queryClient = useQueryClient();
  const done = (updated: JobCard) => {
    queryClient.setQueryData(['job-card', card.id], updated);
    void queryClient.invalidateQueries({ queryKey: ['job-cards'] });
  };
  const assign = useAction((mechanicId: string) => jobCardsApi.assign(card.id, mechanicId), {
    success: (c) => `Assigned to ${c.assignedName}`,
    onSuccess: (c) => {
      setChoice('');
      done(c);
    },
  });
  const unassign = useAction(() => jobCardsApi.unassign(card.id), {
    success: mine ? 'Job given back' : 'Unassigned',
    onSuccess: done,
  });
  const take = useAction(() => jobCardsApi.take(card.id), {
    success: 'The job is yours',
    onSuccess: done,
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'already-assigned') {
        void queryClient.invalidateQueries({ queryKey: ['job-card', card.id] });
      }
      return false;
    },
  });

  const others = (mechanics.data ?? []).filter((m) => m.id !== card.assignedTo);
  return (
    <section
      aria-label="Assignment"
      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 text-sm"
    >
      <p>
        {card.assignedTo ? (
          <>
            <span className="text-muted-foreground">Assigned to </span>
            <span className="font-medium">{mine ? 'you' : card.assignedName}</span>
            {card.assignedBy && card.assignedAt && (
              <span className="text-muted-foreground">
                {' '}
                · {card.assignedBy === card.assignedName ? 'took it' : `by ${card.assignedBy}`}{' '}
                {formatDateTime(card.assignedAt, zone)}
              </span>
            )}
          </>
        ) : (
          <span className="text-muted-foreground">Unassigned: any mechanic here may take it.</span>
        )}
        {mechanic && card.assignedTo && !mine && card.status !== 'COMPLETED' && (
          <span className="block text-muted-foreground">
            Only {card.assignedName} works on this job. Ask the desk to reassign it.
          </span>
        )}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {desk && card.status !== 'COMPLETED' && (
          <>
            <Select
              aria-label="Mechanic"
              value={choice}
              onChange={(e) => setChoice(e.target.value)}
              disabled={mechanics.isPending}
              className="w-44"
            >
              <option value="">{card.assignedTo ? 'Reassign to…' : 'Assign to…'}</option>
              {others.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.username}
                </option>
              ))}
            </Select>
            <Button size="sm" disabled={!choice || assign.isPending} onClick={() => assign.mutate(choice)}>
              {card.assignedTo ? 'Reassign' : 'Assign'}
            </Button>
            {card.assignedTo && (
              <Button
                size="sm"
                variant="ghost"
                disabled={unassign.isPending}
                onClick={() => unassign.mutate()}
              >
                Unassign
              </Button>
            )}
          </>
        )}
        {mechanic && workable && !card.assignedTo && (
          <Button size="sm" disabled={take.isPending} onClick={() => take.mutate()}>
            Take this job
          </Button>
        )}
        {mechanic && mine && card.status !== 'COMPLETED' && (
          <Button size="sm" variant="outline" disabled={unassign.isPending} onClick={() => unassign.mutate()}>
            Give back
          </Button>
        )}
      </div>
    </section>
  );
}
