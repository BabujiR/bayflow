package com.bayflow.appointment.domain;

import java.time.Instant;
import java.util.UUID;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.FetchType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;

import org.hibernate.annotations.Immutable;
import org.hibernate.annotations.TenantId;

/** One change to a booking, as it happened: what, who (and how), when, and what changed. Never changed. */
@Entity
@Immutable
@Table(name = "apt_appointment_events")
public class AppointmentEvent {

    public enum Type {
        BOOKED, BOOKED_ONLINE, ESTIMATE_STARTED, SCHEDULED, CONFIRMED, RESCHEDULED, RESCHEDULED_BY_LINK,
        ARRIVED, CHECKED_IN, JOB_CARD_OPENED, NO_SHOW, CANCELLED, CANCELLED_BY_LINK, CLAIMED
    }

    /** Staff in the app; the customer in the app (or on the booking page); the e-mailed link; the system. */
    public enum ActorKind { STAFF, CUSTOMER, LINK, SYSTEM }

    /** Who acted. {@code name}: a staff member's username, or a description ("Customer (private link)"). */
    public record Actor(ActorKind kind, UUID id, String name) {
    }

    /** What changed: the old and new time, the length, the odometer, a reason or note (any may be null). */
    public record Change(Instant from, Instant to, Integer minutes, Integer mileage, String note) {

        public static final Change NONE = new Change(null, null, null, null, null);

        public static Change at(Instant to, int minutes) {
            return new Change(null, to, minutes, null, null);
        }

        public static Change moved(Instant from, Instant to, int minutes) {
            return new Change(from, to, minutes, null, null);
        }

        public static Change note(String note) {
            return new Change(null, null, null, null, note);
        }
    }

    @Id
    private UUID id;

    /** Order of writing (the database numbers rows as they are added). */
    @Column(name = "seq", insertable = false, updatable = false)
    private Long seq;

    @TenantId
    @Column(name = "tenant_id", nullable = false, updatable = false)
    private UUID tenantId;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "appointment_id", nullable = false, updatable = false)
    private Appointment appointment;

    @Enumerated(EnumType.STRING)
    @Column(name = "type", nullable = false, length = 30)
    private Type type;

    @Enumerated(EnumType.STRING)
    @Column(name = "actor_kind", nullable = false, length = 10)
    private ActorKind actorKind;

    @Column(name = "actor_id")
    private UUID actorId;

    @Column(name = "actor_name", length = 100)
    private String actorName;

    @Column(name = "scheduled_from")
    private Instant scheduledFrom;

    @Column(name = "scheduled_to")
    private Instant scheduledTo;

    @Column(name = "duration_minutes")
    private Integer durationMinutes;

    @Column(name = "mileage")
    private Integer mileage;

    @Column(name = "note", length = 300)
    private String note;

    @Column(name = "request_id", length = 64)
    private String requestId;

    @Column(name = "occurred_at", nullable = false)
    private Instant occurredAt;

    protected AppointmentEvent() {
        // for JPA
    }

    public static AppointmentEvent of(Appointment appointment, Type type, Actor actor, Change change,
            String requestId, Instant now) {
        AppointmentEvent e = new AppointmentEvent();
        e.id = UUID.randomUUID();
        e.appointment = appointment;
        e.type = type;
        e.actorKind = actor.kind();
        e.actorId = actor.id();
        e.actorName = cut(actor.name(), 100);
        e.scheduledFrom = change.from();
        e.scheduledTo = change.to();
        e.durationMinutes = change.minutes();
        e.mileage = change.mileage();
        e.note = cut(change.note(), 300);
        e.requestId = cut(requestId, 64);
        e.occurredAt = now;
        return e;
    }

    private static String cut(String value, int max) {
        return value == null || value.length() <= max ? value : value.substring(0, max);
    }

    public UUID getId() { return id; }
    public Type getType() { return type; }
    public ActorKind getActorKind() { return actorKind; }
    public UUID getActorId() { return actorId; }
    public String getActorName() { return actorName; }
    public Instant getScheduledFrom() { return scheduledFrom; }
    public Instant getScheduledTo() { return scheduledTo; }
    public Integer getDurationMinutes() { return durationMinutes; }
    public Integer getMileage() { return mileage; }
    public String getNote() { return note; }
    public String getRequestId() { return requestId; }
    public Instant getOccurredAt() { return occurredAt; }
}
