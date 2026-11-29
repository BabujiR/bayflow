import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import type { JobCard } from '@/api/types';
import { greeting, waited } from '@/features/desk/AdvisorDashboard';
import { renderApp } from '@/test/render';
import { appointment, jobCard, pageOf, server, sessionFor, user } from '@/test/server';

const TWO_DAYS_AGO = new Date(Date.now() - 2 * 86_400_000 - 60_000).toISOString();

function card(id: string, registration: string, overrides: Partial<JobCard> = {}) {
  return jobCard({ id, registration, updatedAt: TWO_DAYS_AGO, ...overrides });
}

/** A busy day: appointments, job cards in every state the desk cares about, invoices, due cars. */
function busyDay() {
  const vehicle = (registration: string) => ({ ...appointment().vehicle, registration });
  return [
    sessionFor(user('SERVICE_ADVISOR', 'advisor1')),
    http.get('*/api/v1/appointments', () =>
      HttpResponse.json(
        pageOf([
          appointment({ id: 'a1', status: 'BOOKED', vehicle: vehicle('BOOK 1') }),
          appointment({ id: 'a2', status: 'CONFIRMED', vehicle: vehicle('CONF 1') }),
          appointment({ id: 'a3', status: 'ARRIVED', vehicle: vehicle('ARR 1') }),
          appointment({ id: 'a4', status: 'CANCELLED', vehicle: vehicle('GONE 1') }),
        ]),
      ),
    ),
    http.get('*/api/v1/job-cards', ({ request }) => {
      const status = new URL(request.url).searchParams.get('status');
      const cards: Record<string, JobCard[]> = {
        AWAITING_APPROVAL: [
          card('j-wait', 'WAIT 1', { status: 'AWAITING_APPROVAL' }),
          card('j-wait2', 'WAIT 2'),
        ],
        INSPECTED: [card('j-insp', 'INSP 1', { status: 'INSPECTED' })],
        APPROVED: [
          card('j-free', 'FREE 1', { status: 'APPROVED' }),
          card('j-taken', 'TAKEN 1', { status: 'APPROVED', assignedTo: 'm2', assignedName: 'mechanic2' }),
        ],
        IN_PROGRESS: [
          card('j-work', 'WORK 1', { status: 'IN_PROGRESS', assignedTo: 'm1', assignedName: 'mechanic1' }),
        ],
      };
      return HttpResponse.json(pageOf(cards[status ?? ''] ?? []));
    }),
    http.get('*/api/v1/invoices', ({ request }) => {
      const status = new URL(request.url).searchParams.get('status');
      if (status === 'UNPAID') {
        return HttpResponse.json({ ...pageOf([]), totalElements: 3 });
      }
      if (status === 'DRAFT') {
        return HttpResponse.json(
          pageOf([
            {
              id: 'i1',
              number: null,
              status: 'DRAFT',
              jobCardId: 'j-done',
              locationId: '00000000-0000-0000-0000-000000000001',
              customerName: 'Dee Raft',
              registration: 'DRAFT 1',
              currency: 'USD',
              total: 100,
              balanceDue: 100,
              issuedAt: null,
              dueAt: null,
              createdAt: TWO_DAYS_AGO,
            },
          ]),
        );
      }
      return HttpResponse.json(pageOf([]));
    }),
    http.get('*/api/v1/service-due', () => HttpResponse.json([{}, {}])),
  ];
}

describe("service advisor's dashboard", () => {
  it('counts the day and opens the right list from each tile', async () => {
    server.use(...busyDay());
    const { router } = renderApp('/');

    expect(
      await screen.findByRole('heading', { name: /^Good (morning|afternoon|evening), advisor1$/ }),
    ).toBeInTheDocument();
    const glance = screen.getByRole('region', { name: 'Today at a glance' });
    // Cancelled bookings don't count.
    expect(await within(glance).findByRole('link', { name: "Today's appointments: 3" })).toBeInTheDocument();
    expect(within(glance).getByText('2 still to arrive')).toBeInTheDocument();
    expect(within(glance).getByRole('link', { name: 'Waiting to check in: 1' })).toBeInTheDocument();
    expect(
      await within(glance).findByRole('link', { name: 'Awaiting approval: 2' }, { timeout: 5_000 }),
    ).toBeInTheDocument();
    expect(within(glance).getByRole('link', { name: 'In the workshop: 3' })).toBeInTheDocument();
    expect(await within(glance).findByRole('link', { name: 'Unpaid invoices: 3' })).toHaveAttribute(
      'href',
      '/invoices?status=UNPAID',
    );
    // No menu cards any more.
    expect(screen.queryByRole('heading', { name: /^Welcome/ })).not.toBeInTheDocument();

    await userEvent.click(within(glance).getByRole('link', { name: 'Unassigned jobs: 1' }));
    expect(router.state.location.pathname).toBe('/job-cards');
    expect(await screen.findByLabelText('Mechanic')).toHaveValue('none');
  });

  it('lists what is waiting on the desk, oldest first, and who is on what', async () => {
    server.use(...busyDay());
    renderApp('/');

    const todo = await screen.findByRole('region', { name: 'Needs your attention' });
    // The list waits for every job card list and the draft invoices (several requests).
    const estimate = await within(todo).findByText('Write the estimate', {}, { timeout: 5_000 });
    expect(estimate.closest('a')).toHaveAttribute('href', '/job-cards/j-insp');
    expect(estimate.closest('a')).toHaveTextContent('INSP 1 · Jane Doe');
    expect(within(todo).getAllByText('Waiting for the customer')).toHaveLength(2);
    expect(within(todo).getByText('Assign a mechanic').closest('a')).toHaveTextContent('FREE 1');
    expect(within(todo).queryByText(/TAKEN 1/)).not.toBeInTheDocument();
    const draft = within(todo).getByText('Issue the draft invoice').closest('a');
    expect(draft).toHaveAttribute('href', '/invoices/i1');
    expect(draft).toHaveTextContent('DRAFT 1 · Dee Raft');
    expect(within(todo).getAllByText('2 days').length).toBeGreaterThan(0);

    const floor = screen.getByRole('region', { name: 'On the workshop floor' });
    const rows = within(floor).getAllByRole('listitem');
    // In progress first, then approved and waiting.
    expect(rows[0]).toHaveTextContent('WORK 1');
    expect(rows[0]).toHaveTextContent('mechanic1');
    expect(within(floor).getByText('FREE 1').closest('a')).toHaveTextContent('Unassigned');

    expect(await screen.findByText(/vehicles are due for a service in the next 14 days/)).toBeInTheDocument();
  });

  it('checks an arrival in from the dashboard', async () => {
    server.use(...busyDay());
    renderApp('/');

    const arrivals = await screen.findByRole('region', { name: 'Next arrivals' });
    expect(await within(arrivals).findByText('ARR 1', {}, { timeout: 5_000 })).toBeInTheDocument();
    expect(within(arrivals).queryByText('GONE 1')).not.toBeInTheDocument();
    await userEvent.click(within(arrivals).getByRole('button', { name: 'Check in' }));
    expect(await screen.findByRole('dialog', { name: 'Check in vehicle' })).toBeInTheDocument();
  });

  it('says when nothing is waiting', async () => {
    server.use(sessionFor(user('SERVICE_ADVISOR', 'advisor1')));
    renderApp('/');

    expect(await screen.findByText('Nothing waiting on you. 🎉', {}, { timeout: 5_000 })).toBeInTheDocument();
    expect(await screen.findByText('Nobody else is expected today.')).toBeInTheDocument();
    expect(screen.getByText('No cars are being worked on.')).toBeInTheDocument();
  });

  it('finds a customer from the search box', async () => {
    server.use(sessionFor(user('SERVICE_ADVISOR', 'advisor1')));
    const { router } = renderApp('/');

    await userEvent.type(await screen.findByRole('searchbox', { name: 'Find a customer' }), 'jane{Enter}');
    expect(router.state.location.pathname).toBe('/customers');
    expect(router.state.location.search).toBe('?q=jane');
  });

  it('greets by the time of day where the shop is, and says how long things have waited', () => {
    expect(greeting(new Date('2026-11-28T14:00:00Z'), 'America/New_York')).toBe('Good morning');
    expect(greeting(new Date('2026-11-28T19:00:00Z'), 'America/New_York')).toBe('Good afternoon');
    expect(greeting(new Date('2026-11-29T00:30:00Z'), 'America/New_York')).toBe('Good evening');

    const now = new Date('2026-11-28T12:00:00Z');
    expect(waited('2026-11-28T11:58:00Z', now)).toBe('just now');
    expect(waited('2026-11-28T11:20:00Z', now)).toBe('40 min');
    expect(waited('2026-11-28T09:00:00Z', now)).toBe('3 h');
    expect(waited('2026-11-27T11:00:00Z', now)).toBe('1 day');
    expect(waited('2026-11-25T12:00:00Z', now)).toBe('3 days');
  });
});
