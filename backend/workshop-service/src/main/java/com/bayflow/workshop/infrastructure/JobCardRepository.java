package com.bayflow.workshop.infrastructure;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.transaction.annotation.Transactional;

import com.bayflow.workshop.domain.JobCard;
import com.bayflow.workshop.domain.JobCardStatus;

/**
 * Every query here runs in a transaction (read-only unless a method says otherwise), so the
 * workshop is always passed to PostgreSQL for row-level security: query methods declared in
 * a Spring Data interface are not transactional by default, and without a transaction the
 * database would see no workshop and return nothing.
 */
@Transactional(readOnly = true)
public interface JobCardRepository extends JpaRepository<JobCard, UUID>, JpaSpecificationExecutor<JobCard> {

    Optional<JobCard> findByAppointmentId(UUID appointmentId);

    Page<JobCard> findByStatus(JobCardStatus status, Pageable pageable);

    /** Quick estimates whose car hasn't come in yet. */
    Page<JobCard> findByArrivedAtIsNull(Pageable pageable);

    Page<JobCard> findByStatusAndArrivedAtIsNull(JobCardStatus status, Pageable pageable);

    /** Cars at (or through) the shop. */
    Page<JobCard> findByArrivedAtIsNotNull(Pageable pageable);

    Page<JobCard> findByStatusAndArrivedAtIsNotNull(JobCardStatus status, Pageable pageable);

    Page<JobCard> findByCustomerUserId(UUID customerUserId, Pageable pageable);

    Page<JobCard> findByCustomerUserIdAndStatus(UUID customerUserId, JobCardStatus status, Pageable pageable);

    /**
     * A mechanic takes an unassigned job, in one statement: of two taking it at the same moment,
     * only one changes the row (1 returned); the other gets 0. Not for a completed job, or a quick
     * estimate whose car hasn't come in.
     */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Transactional
    @Query("""
            update JobCard c set c.assignedTo = :mechanic, c.assignedName = :name, c.assignedAt = :now,
                c.assignedBy = :name, c.updatedAt = :now, c.version = c.version + 1
            where c.id = :id and c.assignedTo is null and c.arrivedAt is not null
              and c.status <> com.bayflow.workshop.domain.JobCardStatus.COMPLETED
            """)
    int take(@Param("id") UUID id, @Param("mechanic") UUID mechanic, @Param("name") String name,
            @Param("now") Instant now);
}
