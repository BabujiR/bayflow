package com.bayflow.appointment.infrastructure;

import java.util.List;
import java.util.UUID;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.transaction.annotation.Transactional;

import com.bayflow.appointment.domain.AppointmentEvent;

/** Runs every query in a transaction, so PostgreSQL knows the workshop (row-level security). */
@Transactional(readOnly = true)
public interface AppointmentEventRepository extends JpaRepository<AppointmentEvent, UUID> {

    /** A booking's history, in the order it was written. */
    List<AppointmentEvent> findByAppointmentIdOrderBySeqAsc(UUID appointmentId);
}
