-- Booking history: one row per change to a booking (booked, confirmed, moved, checked in,
-- cancelled…), who made it and how (staff, the customer in the app or by the e-mailed link, the
-- system), written in the same transaction as the change. Append-only: the services may add rows
-- and read them, never change or remove them.
CREATE TABLE apt_appointment_events (
    id               uuid         PRIMARY KEY,
    -- Order of writing: several changes can share a timestamp.
    seq              bigint       GENERATED ALWAYS AS IDENTITY,
    tenant_id        uuid         NOT NULL,
    appointment_id   uuid         NOT NULL REFERENCES apt_appointments (id) ON DELETE CASCADE,
    type             varchar(30)  NOT NULL,
    actor_kind       varchar(10)  NOT NULL,
    actor_id         uuid,
    actor_name       varchar(100),
    scheduled_from   timestamptz,
    scheduled_to     timestamptz,
    duration_minutes integer,
    mileage          integer,
    note             varchar(300),
    request_id       varchar(64),
    occurred_at      timestamptz  NOT NULL,
    CONSTRAINT ck_apt_appointment_events_type CHECK (type IN ('BOOKED', 'BOOKED_ONLINE', 'ESTIMATE_STARTED',
        'SCHEDULED', 'CONFIRMED', 'RESCHEDULED', 'RESCHEDULED_BY_LINK', 'ARRIVED', 'CHECKED_IN',
        'JOB_CARD_OPENED', 'NO_SHOW', 'CANCELLED', 'CANCELLED_BY_LINK', 'CLAIMED')),
    CONSTRAINT ck_apt_appointment_events_actor CHECK (actor_kind IN ('STAFF', 'CUSTOMER', 'LINK', 'SYSTEM'))
);

CREATE INDEX ix_apt_appointment_events_appointment ON apt_appointment_events (appointment_id, seq);

GRANT SELECT, INSERT ON apt_appointment_events TO ${app_role};

ALTER TABLE apt_appointment_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON apt_appointment_events
    USING (tenant_id = NULLIF(current_setting('app.tenant', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant', true), '')::uuid);
