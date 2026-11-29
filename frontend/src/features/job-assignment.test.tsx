import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';

import type { JobCard } from '@/api/types';
import { renderApp } from '@/test/render';
import { appointment, jobCard, pageOf, server, sessionFor, user } from '@/test/server';

const CARD_PATH = `/job-cards/${jobCard().id}`;
const ME = user('MECHANIC', 'mechanic1').id;
const MECHANIC_ID = 'u0000000-0000-0000-0000-00000000000m';
const approved: Partial<JobCard> = { status: 'APPROVED', arrivedAt: '2026-11-10T14:00:00Z' };

function serveCard(card: JobCard) {
  return http.get('*/api/v1/job-cards/:id', () => HttpResponse.json(card));
}

describe('assigning a job card', () => {
  it('lets the desk assign a mechanic who works at the location', async () => {
    let body: unknown;
    server.use(
      sessionFor(user('SERVICE_ADVISOR', 'advisor1')),
      serveCard(jobCard(approved)),
      http.post('*/api/v1/job-cards/:id/assign', async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(
          jobCard({
            ...approved,
            assignedTo: MECHANIC_ID,
            assignedName: 'mechanic1',
            assignedBy: 'advisor1',
          }),
        );
      }),
    );
    renderApp(CARD_PATH);

    const panel = await screen.findByRole('region', { name: 'Assignment' });
    expect(within(panel).getByText(/Unassigned/)).toBeInTheDocument();
    await within(panel).findByRole('option', { name: 'mechanic1' });
    await userEvent.selectOptions(within(panel).getByLabelText('Mechanic'), 'mechanic1');
    await userEvent.click(within(panel).getByRole('button', { name: 'Assign' }));

    await vi.waitFor(() => expect(body).toEqual({ mechanicId: MECHANIC_ID }));
    expect(await within(panel).findByText('mechanic1')).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Unassign' })).toBeInTheDocument();
  });

  it("keeps a mechanic's hands off a job assigned to someone else", async () => {
    server.use(
      sessionFor(user('MECHANIC', 'mechanic1')),
      serveCard(jobCard({ ...approved, assignedTo: 'someone-else', assignedName: 'mechanic2' })),
    );
    renderApp(CARD_PATH);

    expect(await screen.findByText(/Only mechanic2 works on this job/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start work' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Take this job' })).not.toBeInTheDocument();
  });

  it('lets a mechanic take an unassigned job, then give it back', async () => {
    server.use(
      sessionFor(user('MECHANIC', 'mechanic1')),
      serveCard(jobCard(approved)),
      http.post('*/api/v1/job-cards/:id/take', () =>
        HttpResponse.json(jobCard({ ...approved, assignedTo: ME, assignedName: 'mechanic1' })),
      ),
      http.post('*/api/v1/job-cards/:id/unassign', () => HttpResponse.json(jobCard(approved))),
    );
    renderApp(CARD_PATH);

    await userEvent.click(await screen.findByRole('button', { name: 'Take this job' }));
    const panel = screen.getByRole('region', { name: 'Assignment' });
    expect(await within(panel).findByText('you')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start work' })).toBeInTheDocument();

    await userEvent.click(within(panel).getByRole('button', { name: 'Give back' }));
    expect(await within(panel).findByRole('button', { name: 'Take this job' })).toBeInTheDocument();
  });

  it('assigns the mechanic chosen at check-in', async () => {
    let assigned: unknown;
    server.use(
      sessionFor(user('SERVICE_ADVISOR', 'advisor1')),
      http.get('*/api/v1/appointments', () =>
        HttpResponse.json(pageOf([appointment({ id: 'a-arrived', status: 'ARRIVED' })])),
      ),
      http.post('*/api/v1/appointments/a-arrived/check-in', () =>
        HttpResponse.json(appointment({ id: 'a-arrived', status: 'CHECKED_IN', jobCardId: 'j1' })),
      ),
      http.post('*/api/v1/job-cards/j1/assign', async ({ request }) => {
        assigned = await request.json();
        return HttpResponse.json(jobCard({ id: 'j1', assignedTo: MECHANIC_ID, assignedName: 'mechanic1' }));
      }),
    );
    renderApp('/board');

    const arrived = await screen.findByRole('region', { name: 'Arrived' });
    await userEvent.click(within(arrived).getByRole('button', { name: 'Check in' }));
    const dialog = await screen.findByRole('dialog', { name: 'Check in vehicle' });
    await userEvent.type(within(dialog).getByLabelText('Odometer reading (miles)'), '12480');
    await within(dialog).findByRole('option', { name: 'mechanic1' });
    await userEvent.selectOptions(within(dialog).getByLabelText('Mechanic (optional)'), 'mechanic1');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Check in' }));

    await vi.waitFor(() => expect(assigned).toEqual({ mechanicId: MECHANIC_ID }));
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});

describe('My jobs', () => {
  it('puts my jobs first and lets me take an unassigned one', async () => {
    const asked: string[] = [];
    let taken = false;
    server.use(
      sessionFor(user('MECHANIC', 'mechanic1')),
      http.get('*/api/v1/job-cards', ({ request }) => {
        const url = new URL(request.url);
        const assigned = url.searchParams.get('assigned') ?? '';
        const status = url.searchParams.get('status');
        asked.push(assigned);
        if (status !== 'APPROVED') return HttpResponse.json(pageOf([]));
        if (assigned === 'me') {
          const mineNow = [jobCard({ ...approved, id: 'j-mine', registration: 'MINE 1', assignedTo: ME })];
          if (taken) {
            mineNow.push(jobCard({ ...approved, id: 'j-free', registration: 'FREE 1', assignedTo: ME }));
          }
          return HttpResponse.json(pageOf(mineNow));
        }
        return HttpResponse.json(
          pageOf(taken ? [] : [jobCard({ ...approved, id: 'j-free', registration: 'FREE 1' })]),
        );
      }),
      http.post('*/api/v1/job-cards/j-free/take', () => {
        taken = true;
        return HttpResponse.json(
          jobCard({ ...approved, id: 'j-free', registration: 'FREE 1', assignedTo: ME }),
        );
      }),
    );
    renderApp('/my-jobs');

    const mine = await screen.findByRole('region', { name: 'Assigned to me' });
    const unassigned = screen.getByRole('region', { name: 'Unassigned' });
    // Mine come first on the page.
    expect(mine.compareDocumentPosition(unassigned) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(await within(mine).findByText('MINE 1')).toBeInTheDocument();
    expect(within(mine).queryByRole('button', { name: /^Take/ })).not.toBeInTheDocument();
    expect(await within(unassigned).findByText('FREE 1')).toBeInTheDocument();
    expect(asked).not.toContain('');

    await userEvent.click(within(unassigned).getByRole('button', { name: 'Take FREE 1' }));
    // It moves up to my jobs.
    expect(await within(mine).findByText('FREE 1')).toBeInTheDocument();
    expect(within(unassigned).queryByText('FREE 1')).not.toBeInTheDocument();
  });
});
