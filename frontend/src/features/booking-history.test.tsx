import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import type { BookingHistoryEntry } from '@/api/types';
import { renderApp } from '@/test/render';
import { appointment, pageOf, server, sessionFor, user } from '@/test/server';

function entry(overrides: Partial<BookingHistoryEntry>): BookingHistoryEntry {
  return {
    type: 'BOOKED',
    actorKind: 'CUSTOMER',
    actor: 'Customer',
    at: '2026-11-22T20:07:00Z',
    from: null,
    to: null,
    minutes: null,
    mileage: null,
    note: null,
    reconstructed: false,
    ...overrides,
  };
}

describe('booking history', () => {
  it('shows staff every change to a booking, who made it and how', async () => {
    server.use(
      sessionFor(user('SERVICE_ADVISOR', 'advisor1')),
      http.get('*/api/v1/appointments', () =>
        HttpResponse.json(pageOf([appointment({ status: 'CONFIRMED' })])),
      ),
      http.get('*/api/v1/appointments/:id/history', () =>
        HttpResponse.json([
          entry({
            type: 'BOOKED_ONLINE',
            actor: 'Customer (online booking)',
            to: '2030-01-15T15:00:00Z',
            minutes: 60,
          }),
          entry({
            type: 'RESCHEDULED',
            actorKind: 'STAFF',
            actor: 'advisor1',
            at: '2026-11-24T15:15:00Z',
            from: '2030-01-15T15:00:00Z',
            to: '2030-01-16T19:00:00Z',
            minutes: 60,
          }),
          entry({
            type: 'CANCELLED_BY_LINK',
            actorKind: 'LINK',
            actor: 'Customer (private link)',
            note: 'Sold the car',
          }),
        ]),
      ),
    );
    renderApp('/appointments');

    await userEvent.click(await screen.findByRole('button', { name: 'History' }, { timeout: 10_000 }));
    const list = await screen.findByRole('list', { name: 'Booking history' });
    const items = within(list).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Booked online');
    expect(items[0]).toHaveTextContent('Customer (online booking)');
    expect(items[1]).toHaveTextContent('Moved');
    expect(items[1]).toHaveTextContent('advisor1');
    expect(items[1]).toHaveTextContent('→');
    expect(items[2]).toHaveTextContent('Cancelled by the customer');
    expect(items[2]).toHaveTextContent('“Sold the car”');
  });

  it('is not offered to customers', async () => {
    server.use(
      sessionFor(user('CUSTOMER', 'customer1')),
      http.get('*/api/v1/appointments', () => HttpResponse.json(pageOf([appointment()]))),
    );
    renderApp('/appointments');

    await screen.findByText('Your service bookings, upcoming first.', {}, { timeout: 10_000 });
    expect(screen.queryByRole('button', { name: 'History' })).not.toBeInTheDocument();
  });
});
