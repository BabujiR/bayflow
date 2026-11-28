package com.bayflow.appointment.application;

import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;

import org.springframework.security.authentication.AnonymousAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import com.bayflow.appointment.domain.Appointment;
import com.bayflow.appointment.domain.AppointmentEvent;
import com.bayflow.appointment.domain.AppointmentEvent.Actor;
import com.bayflow.appointment.domain.AppointmentEvent.ActorKind;
import com.bayflow.appointment.domain.AppointmentEvent.Change;
import com.bayflow.appointment.domain.AppointmentEvent.Type;
import com.bayflow.appointment.domain.AppointmentStatus;
import com.bayflow.appointment.infrastructure.AppointmentEventRepository;
import com.bayflow.ops.RequestIds;
import com.bayflow.security.CurrentUser;

import io.swagger.v3.oas.annotations.media.Schema;

/**
 * Each booking's history: every change (booked, confirmed, moved, checked in, cancelled…), who
 * made it and how, written in the same transaction as the change (so there is never one without
 * the other). Rows are only ever added.
 */
@Service
public class BookingHistory {

    /** One line of the history. {@code reconstructed}: from the booking's own dates (before history was kept). */
    @Schema(name = "BookingHistoryEntry")
    public record Entry(Type type, ActorKind actorKind, String actor, Instant at, Instant from, Instant to,
            Integer minutes, Integer mileage, String note, boolean reconstructed) {

        static Entry of(AppointmentEvent e) {
            return new Entry(e.getType(), e.getActorKind(), e.getActorName(), e.getOccurredAt(), e.getScheduledFrom(),
                    e.getScheduledTo(), e.getDurationMinutes(), e.getMileage(), e.getNote(), false);
        }
    }

    public static final Actor PRIVATE_LINK = new Actor(ActorKind.LINK, null, "Customer (private link)");
    public static final Actor ONLINE_BOOKING = new Actor(ActorKind.CUSTOMER, null, "Customer (online booking)");
    public static final Actor SYSTEM = new Actor(ActorKind.SYSTEM, null, "System");

    private final AppointmentEventRepository events;
    private final Clock clock;

    public BookingHistory(AppointmentEventRepository events, Clock clock) {
        this.events = events;
        this.clock = clock;
    }

    /** Records a change made by whoever is signed in (staff or customer), or the system when nobody is. */
    @Transactional(propagation = Propagation.MANDATORY)
    public void record(Appointment appointment, Type type, Change change) {
        recordAs(appointment, type, signedIn(), change);
    }

    /** Records a change made by a given actor (the e-mailed link, the online booking page, the system). */
    @Transactional(propagation = Propagation.MANDATORY)
    public void recordAs(Appointment appointment, Type type, Actor actor, Change change) {
        events.save(AppointmentEvent.of(appointment, type, actor, change, RequestIds.current(), clock.instant()));
    }

    /**
     * The booking's history, oldest first. A booking from before history was kept gets the
     * milestones its own dates show, without names.
     */
    @Transactional(readOnly = true)
    public List<Entry> of(Appointment appointment) {
        List<AppointmentEvent> recorded = events.findByAppointmentIdOrderBySeqAsc(appointment.getId());
        if (!recorded.isEmpty()) {
            return recorded.stream().map(Entry::of).toList();
        }
        return reconstructed(appointment);
    }

    static List<Entry> reconstructed(Appointment a) {
        List<Entry> out = new ArrayList<>();
        boolean estimate = a.getStatus() == AppointmentStatus.ESTIMATE;
        Type first = estimate ? Type.ESTIMATE_STARTED : a.isBookedOnline() ? Type.BOOKED_ONLINE : Type.BOOKED;
        out.add(old(first, null, a.getCreatedAt(), estimate ? null : a.getScheduledAt(),
                estimate ? null : a.getDurationMinutes(), null, null));
        if (a.getConfirmedAt() != null) {
            out.add(old(Type.CONFIRMED, null, a.getConfirmedAt(), null, null, null, null));
        }
        if (a.getCustomerChangedAt() != null && a.getCustomerReschedules() > 0) {
            out.add(old(Type.RESCHEDULED_BY_LINK, ActorKind.LINK, a.getCustomerChangedAt(), a.getScheduledAt(), null,
                    null, null));
        }
        if (a.getArrivedAt() != null) {
            out.add(old(Type.ARRIVED, null, a.getArrivedAt(), null, null, null, null));
        }
        if (a.getCheckedInAt() != null) {
            out.add(old(Type.CHECKED_IN, null, a.getCheckedInAt(), null, null, a.getArrivalMileage(), null));
        }
        if (a.getCancelledAt() != null) {
            out.add(old(Type.CANCELLED, a.isCancelledByCustomer() ? ActorKind.CUSTOMER : ActorKind.STAFF,
                    a.getCancelledAt(), null, null, null, a.getCancelReason()));
        }
        if (a.getStatus() == AppointmentStatus.NO_SHOW) {
            out.add(old(Type.NO_SHOW, null, a.getUpdatedAt(), null, null, null, null));
        }
        out.sort(Comparator.comparing(Entry::at));
        return List.copyOf(out);
    }

    private static Entry old(Type type, ActorKind kind, Instant at, Instant to, Integer minutes, Integer mileage,
            String note) {
        return new Entry(type, kind, null, at, null, to, minutes, mileage, note, true);
    }

    private static Actor signedIn() {
        Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
        if (authentication == null || !authentication.isAuthenticated()
                || authentication instanceof AnonymousAuthenticationToken) {
            return SYSTEM;
        }
        CurrentUser user = CurrentUser.from(authentication);
        if (user.isSystem()) {
            return SYSTEM;
        }
        UUID id;
        try {
            id = UUID.fromString(user.subject());
        } catch (IllegalArgumentException e) {
            id = null;
        }
        if (user.isCustomer()) {
            return new Actor(ActorKind.CUSTOMER, id, "Customer");
        }
        return new Actor(ActorKind.STAFF, id, user.username());
    }
}
