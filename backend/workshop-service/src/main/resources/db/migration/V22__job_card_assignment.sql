-- Job cards assigned to a mechanic: by the desk (assign, reassign, unassign), or a mechanic takes an
-- unassigned one. assigned_name keeps the username as it was, for lists and the timeline.
ALTER TABLE ws_job_cards
    ADD COLUMN assigned_to   uuid,
    ADD COLUMN assigned_name varchar(100),
    ADD COLUMN assigned_at   timestamptz,
    ADD COLUMN assigned_by   varchar(100),
    ADD CONSTRAINT ck_ws_job_cards_assigned CHECK ((assigned_to IS NULL) = (assigned_at IS NULL));

-- "My jobs" and "Unassigned" lists.
CREATE INDEX ix_ws_job_cards_assigned ON ws_job_cards (assigned_to, status);
