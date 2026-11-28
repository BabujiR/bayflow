package com.bayflow.workshop.domain;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Function;

import jakarta.persistence.CascadeType;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.OneToMany;
import jakarta.persistence.OrderBy;
import jakarta.persistence.Table;
import jakarta.persistence.Version;

import org.hibernate.Hibernate;
import org.hibernate.annotations.TenantId;

/**
 * The workshop's record for one checked-in vehicle. It is created from an appointment
 * (exactly one job card per appointment) and moves through inspection, customer approval,
 * work and completion; the methods below enforce the state machine in {@link JobCardAction}.
 */
@Entity
@Table(name = "ws_job_cards")
public class JobCard {

    private static final String ENTITY = "job card";

    @Id
    private UUID id;

    /** The workshop this job card belongs to. Hibernate fills it and filters every query by it. */
    @TenantId
    @Column(name = "tenant_id", nullable = false, updatable = false)
    private UUID tenantId;

    @Column(name = "appointment_id", nullable = false, unique = true)
    private UUID appointmentId;

    @Column(name = "vehicle_id", nullable = false)
    private UUID vehicleId;

    @Column(nullable = false, length = 17)
    private String vin;

    @Column(nullable = false, length = 20)
    private String registration;

    /** The customer's login (JWT "sub"); empty for customers without an account. */
    @Column(name = "customer_user_id")
    private UUID customerUserId;

    @Column(name = "customer_name", nullable = false, length = 100)
    private String customerName;

    /** Odometer reading at check-in. */
    @Column(nullable = false)
    private int mileage;

    /** The location (shop) where the work is done; copied from the appointment, never changes. */
    @Column(name = "location_id", nullable = false, updatable = false)
    private UUID locationId;

    /** The location's hourly labour rate when the card opened; frozen for this job. */
    @Column(name = "labour_rate", nullable = false, precision = 10, scale = 2)
    private BigDecimal labourRate;

    /** ISO 4217 code of every amount on this card; frozen when it opened. */
    @Column(nullable = false, length = 3)
    private String currency;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 30)
    private JobCardStatus status;

    // The collections below are not final: JPA forbids final persistent fields, and Hibernate
    // replaces each list with its own (lazy) collection when it loads a card.
    @OneToMany(mappedBy = "jobCard", cascade = CascadeType.ALL, orphanRemoval = true)
    @OrderBy("createdAt ASC, id ASC")
    @SuppressWarnings("FieldMayBeFinal")
    private List<InspectionFinding> findings = new ArrayList<>();

    @OneToMany(mappedBy = "jobCard", cascade = CascadeType.ALL, orphanRemoval = true)
    @OrderBy("createdAt ASC, id ASC")
    @SuppressWarnings("FieldMayBeFinal")
    private List<RecommendedWorkItem> recommendations = new ArrayList<>();

    @OneToMany(mappedBy = "jobCard", cascade = CascadeType.ALL, orphanRemoval = true)
    @OrderBy("completedAt ASC, id ASC")
    @SuppressWarnings("FieldMayBeFinal")
    private List<WorkLog> workLogs = new ArrayList<>();

    @OneToMany(mappedBy = "jobCard", cascade = CascadeType.ALL, orphanRemoval = true)
    @OrderBy("createdAt ASC, id ASC")
    @SuppressWarnings("FieldMayBeFinal")
    private List<PartUsage> parts = new ArrayList<>();

    @OneToMany(mappedBy = "jobCard", cascade = CascadeType.ALL, orphanRemoval = true)
    @OrderBy("createdAt ASC, id ASC")
    @SuppressWarnings("FieldMayBeFinal")
    private List<LabourEntry> labour = new ArrayList<>();

    @Column(name = "submitted_at")
    private Instant submittedAt;

    /** Username of the advisor who sent the estimate (null on cards from before reports). */
    @Column(name = "submitted_by", length = 100)
    private String submittedBy;

    @Column(name = "decided_at")
    private Instant decidedAt;

    @Column(name = "started_at")
    private Instant startedAt;

    /** When the car reached the shop (check-in). Null for a quick estimate made before the visit. */
    @Column(name = "arrived_at")
    private Instant arrivedAt;

    @Column(name = "completed_at")
    private Instant completedAt;

    /** The mechanic doing the job (null: anyone may take it), with their username at the time. */
    @Column(name = "assigned_to")
    private UUID assignedTo;

    @Column(name = "assigned_name", length = 100)
    private String assignedName;

    @Column(name = "assigned_at")
    private Instant assignedAt;

    /** Who assigned it: a desk user's username, or the mechanic who took it. */
    @Column(name = "assigned_by", length = 100)
    private String assignedBy;

    /** Set on completion. */
    @Column(name = "parts_total", precision = 12, scale = 2)
    private BigDecimal partsTotal;

    @Column(name = "labour_total", precision = 12, scale = 2)
    private BigDecimal labourTotal;

    @Column(name = "grand_total", precision = 12, scale = 2)
    private BigDecimal grandTotal;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    @Version
    private Long version;

    protected JobCard() {
        // for JPA
    }

    public static JobCard open(UUID appointmentId, UUID locationId, UUID vehicleId, String vin,
            String registration, UUID customerUserId, String customerName, int mileage, BigDecimal labourRate,
            String currency, Instant now) {
        if (locationId == null) {
            throw new IllegalArgumentException("A job card needs a location");
        }
        if (mileage < 0) {
            throw new IllegalArgumentException("Mileage cannot be negative");
        }
        if (labourRate == null || labourRate.signum() < 0) {
            throw new IllegalArgumentException("A job card needs a labour rate of zero or more");
        }
        if (currency == null || !currency.matches("[A-Z]{3}")) {
            throw new IllegalArgumentException("A job card needs a three-letter currency code");
        }
        JobCard card = new JobCard();
        card.id = UUID.randomUUID();
        card.appointmentId = appointmentId;
        card.locationId = locationId;
        card.vehicleId = vehicleId;
        card.vin = vin;
        card.registration = registration;
        card.customerUserId = customerUserId;
        card.customerName = customerName;
        card.mileage = mileage;
        card.labourRate = labourRate;
        card.currency = currency;
        card.status = JobCardStatus.OPEN;
        card.arrivedAt = now;
        card.createdAt = now;
        card.updatedAt = now;
        return card;
    }

    // ---- quick estimates (before the visit) -----------------------------------------------

    /** A quick estimate: made before the car comes in, so it hasn't arrived yet. */
    public void awaitArrival() {
        arrivedAt = null;
    }

    /**
     * The visit is checked in: the car is here, with its reading and (now known) VIN and plate.
     * Nothing changes for a card that was opened at check-in.
     */
    public boolean arrive(int checkInMileage, String checkInVin, String checkInRegistration, Instant now) {
        if (arrivedAt != null) {
            return false;
        }
        if (checkInMileage >= mileage) {
            mileage = checkInMileage;
        }
        if (checkInVin != null && !checkInVin.isBlank()) {
            vin = checkInVin;
        }
        if (checkInRegistration != null && !checkInRegistration.isBlank()) {
            registration = checkInRegistration;
        }
        arrivedAt = now;
        updatedAt = now;
        return true;
    }

    /** The job goes to {@code mechanicId} (assigned by the desk, or taken by the mechanic). */
    public void assign(UUID mechanicId, String mechanicName, String by, Instant now) {
        if (status == JobCardStatus.COMPLETED) {
            throw new BusinessRuleException("job-completed", "This job is completed: there is nothing to assign.");
        }
        assignedTo = mechanicId;
        assignedName = mechanicName;
        assignedAt = now;
        assignedBy = by;
        updatedAt = now;
    }

    /** Back to "anyone may take it". */
    public void unassign(Instant now) {
        assignedTo = null;
        assignedName = null;
        assignedAt = null;
        assignedBy = null;
        updatedAt = now;
    }

    /** Assigned, and not to {@code userId}. */
    public boolean isAssignedToSomeoneElse(UUID userId) {
        return assignedTo != null && !assignedTo.equals(userId);
    }

    public boolean isEstimateBeforeVisit() {
        return arrivedAt == null;
    }

    /**
     * The customer won't go ahead (or never answered): the estimate is closed as declined, any
     * undecided items with it. Only before the visit; closing again changes nothing.
     */
    public void closeEstimate(String by, Instant now) {
        if (arrivedAt != null) {
            throw new BusinessRuleException("not-an-estimate",
                    "The car has been checked in: complete the job card instead.");
        }
        if (status == JobCardStatus.DECLINED) {
            return;
        }
        if (status == JobCardStatus.IN_PROGRESS || status == JobCardStatus.COMPLETED) {
            throw new BusinessRuleException("not-an-estimate", "Work on this job card has started.");
        }
        recommendations.stream().filter(RecommendedWorkItem::isPending)
                .forEach(item -> item.decide(false, by + " (estimate closed)", now));
        status = JobCardStatus.DECLINED;
        decidedAt = now;
        updatedAt = now;
    }

    // ---- inspection --------------------------------------------------------------

    /** Records a finding; the first one moves the card from OPEN to INSPECTED. */
    public InspectionFinding addFinding(String description, Severity severity, String recordedBy, Instant now) {
        require(JobCardAction.ADD_FINDING);
        InspectionFinding finding = new InspectionFinding(this, description, severity, recordedBy, now);
        findings.add(finding);
        status = JobCardStatus.INSPECTED;
        updatedAt = now;
        return finding;
    }

    public RecommendedWorkItem addRecommendation(String description, BigDecimal estimatedPartsCost,
            BigDecimal estimatedLabourHours, Instant now) {
        return addRecommendation(description, estimatedPartsCost, estimatedLabourHours, null, now);
    }

    /** cannedJobId: the canned job the advisor started from (null = typed in). */
    public RecommendedWorkItem addRecommendation(String description, BigDecimal estimatedPartsCost,
            BigDecimal estimatedLabourHours, UUID cannedJobId, Instant now) {
        require(JobCardAction.ADD_RECOMMENDATION);
        RecommendedWorkItem item = new RecommendedWorkItem(this, description, estimatedPartsCost,
                estimatedLabourHours, now);
        item.fromCannedJob(cannedJobId);
        recommendations.add(item);
        updatedAt = now;
        return item;
    }

    // ---- approval ------------------------------------------------------------------

    /**
     * Sends the recommendations to the customer. With nothing recommended the card goes
     * straight to DECLINED (inspection only).
     */
    public void submitForApproval(String username, Instant now) {
        require(JobCardAction.SUBMIT_FOR_APPROVAL);
        submittedAt = now;
        submittedBy = username;
        updatedAt = now;
        if (recommendations.isEmpty()) {
            status = JobCardStatus.DECLINED;
            decidedAt = now;
        } else {
            status = JobCardStatus.AWAITING_APPROVAL;
        }
    }

    /**
     * Approves or declines one recommendation. Once every item is decided, the card's
     * status becomes APPROVED, PARTIALLY_APPROVED or DECLINED.
     */
    public RecommendedWorkItem decide(UUID itemId, boolean approve, String decidedBy, Instant now) {
        require(JobCardAction.DECIDE_ITEM);
        RecommendedWorkItem item = findRecommendation(itemId)
                .orElseThrow(() -> new BusinessRuleException("item-not-found",
                        "This job card has no recommendation " + itemId + "."));
        item.decide(approve, decidedBy, now);
        updatedAt = now;
        if (recommendations.stream().noneMatch(RecommendedWorkItem::isPending)) {
            status = outcome();
            decidedAt = now;
        }
        return item;
    }

    private JobCardStatus outcome() {
        long approved = recommendations.stream().filter(RecommendedWorkItem::isApproved).count();
        if (approved == recommendations.size()) {
            return JobCardStatus.APPROVED;
        }
        return approved == 0 ? JobCardStatus.DECLINED : JobCardStatus.PARTIALLY_APPROVED;
    }

    // ---- work ----------------------------------------------------------------------------

    public void start(Instant now) {
        require(JobCardAction.START);
        if (arrivedAt == null) {
            throw new BusinessRuleException("not-arrived",
                    "The car isn't at the shop yet: check its visit in first.");
        }
        status = JobCardStatus.IN_PROGRESS;
        startedAt = now;
        updatedAt = now;
    }

    public WorkLog logWork(UUID recommendationId, String mechanic, String description, Instant now) {
        require(JobCardAction.RECORD_WORK);
        WorkLog log = new WorkLog(this, approvedRecommendation(recommendationId), mechanic, description, now);
        workLogs.add(log);
        updatedAt = now;
        return log;
    }

    public PartUsage addPart(UUID recommendationId, String partNumber, String name, int quantity,
            BigDecimal unitPrice, String recordedBy, Instant now) {
        require(JobCardAction.RECORD_WORK);
        PartUsage part = new PartUsage(this, approvedRecommendation(recommendationId), partNumber, name, quantity,
                unitPrice, recordedBy, now);
        parts.add(part);
        updatedAt = now;
        return part;
    }

    public LabourEntry addLabour(UUID recommendationId, String mechanic, BigDecimal hours, BigDecimal hourlyRate,
            Instant now) {
        require(JobCardAction.RECORD_WORK);
        LabourEntry entry = new LabourEntry(this, approvedRecommendation(recommendationId), mechanic, hours,
                hourlyRate, now);
        labour.add(entry);
        updatedAt = now;
        return entry;
    }

    /**
     * Finishes the job and fixes the totals. Every approved recommendation needs at least one
     * work log first. A DECLINED card completes as inspection only, with zero totals.
     */
    public void complete(Instant now) {
        require(JobCardAction.COMPLETE);
        if (arrivedAt == null) {
            throw new BusinessRuleException("not-arrived",
                    "This estimate was never carried out: close the estimate instead.");
        }
        if (status == JobCardStatus.IN_PROGRESS) {
            List<String> unfinished = recommendations.stream()
                    .filter(RecommendedWorkItem::isApproved)
                    .filter(item -> workLogs.stream().noneMatch(log -> log.getRecommendation() == item))
                    .map(RecommendedWorkItem::getDescription)
                    .toList();
            if (!unfinished.isEmpty()) {
                throw new BusinessRuleException("work-incomplete",
                        "Log the work done for every approved item before completing. Missing: "
                                + String.join(", ", unfinished) + ".");
            }
        }
        partsTotal = sum(parts, PartUsage::lineTotal);
        labourTotal = sum(labour, LabourEntry::cost);
        grandTotal = partsTotal.add(labourTotal);
        status = JobCardStatus.COMPLETED;
        completedAt = now;
        updatedAt = now;
    }

    private RecommendedWorkItem approvedRecommendation(UUID recommendationId) {
        RecommendedWorkItem item = findRecommendation(recommendationId)
                .orElseThrow(() -> new BusinessRuleException("item-not-found",
                        "This job card has no recommendation " + recommendationId + "."));
        if (!item.isApproved()) {
            throw new BusinessRuleException("item-not-approved",
                    "Work can only be recorded against recommendations the customer approved.");
        }
        return item;
    }

    private static <T> BigDecimal sum(List<T> rows, Function<T, BigDecimal> amount) {
        return rows.stream().map(amount).reduce(BigDecimal.ZERO, BigDecimal::add).setScale(2, RoundingMode.HALF_UP);
    }

    // ---- queries -------------------------------------------------------------------------

    public Optional<RecommendedWorkItem> findRecommendation(UUID itemId) {
        return recommendations.stream().filter(i -> i.getId().equals(itemId)).findFirst();
    }

    public boolean isOwnedBy(UUID userId) {
        return customerUserId != null && customerUserId.equals(userId);
    }

    /** Sum of all recommendation estimates. */
    public BigDecimal estimatedTotal(BigDecimal hourlyRate) {
        return recommendations.stream().map(i -> i.estimatedTotal(hourlyRate))
                .reduce(new BigDecimal("0.00"), BigDecimal::add);
    }

    /** Sum of the approved recommendation estimates. */
    public BigDecimal approvedEstimate(BigDecimal hourlyRate) {
        return recommendations.stream().filter(RecommendedWorkItem::isApproved)
                .map(i -> i.estimatedTotal(hourlyRate))
                .reduce(new BigDecimal("0.00"), BigDecimal::add);
    }

    private void require(JobCardAction action) {
        if (!action.isAllowedFrom(status)) {
            throw new InvalidTransitionException(ENTITY, status, action.description());
        }
    }

    // ---- getters ------------------------------------------------------------------------

    public UUID getId() { return id; }
    public UUID getTenantId() { return tenantId; }
    public UUID getAppointmentId() { return appointmentId; }
    public UUID getVehicleId() { return vehicleId; }
    public String getVin() { return vin; }
    public String getRegistration() { return registration; }
    public UUID getCustomerUserId() { return customerUserId; }
    public String getCustomerName() { return customerName; }
    public int getMileage() { return mileage; }
    public UUID getLocationId() { return locationId; }
    public BigDecimal getLabourRate() { return labourRate; }
    public String getCurrency() { return currency; }
    public JobCardStatus getStatus() { return status; }
    /**
     * Loads the child collections (lazy by default) while the transaction is still open, so
     * they can be read after it ends. On the fields themselves: the getters return read-only
     * wrappers, which Hibernate.initialize would not recognise.
     */
    public void loadDetails() {
        Hibernate.initialize(findings);
        Hibernate.initialize(recommendations);
        Hibernate.initialize(workLogs);
        Hibernate.initialize(parts);
        Hibernate.initialize(labour);
    }

    public List<InspectionFinding> getFindings() { return Collections.unmodifiableList(findings); }
    public List<RecommendedWorkItem> getRecommendations() { return Collections.unmodifiableList(recommendations); }
    public List<WorkLog> getWorkLogs() { return Collections.unmodifiableList(workLogs); }
    public List<PartUsage> getParts() { return Collections.unmodifiableList(parts); }
    public List<LabourEntry> getLabour() { return Collections.unmodifiableList(labour); }
    public Instant getStartedAt() { return startedAt; }
    public Instant getArrivedAt() { return arrivedAt; }
    public Instant getCompletedAt() { return completedAt; }
    public UUID getAssignedTo() { return assignedTo; }
    public String getAssignedName() { return assignedName; }
    public Instant getAssignedAt() { return assignedAt; }
    public String getAssignedBy() { return assignedBy; }
    public BigDecimal getPartsTotal() { return partsTotal; }
    public BigDecimal getLabourTotal() { return labourTotal; }
    public BigDecimal getGrandTotal() { return grandTotal; }
    public Instant getSubmittedAt() { return submittedAt; }
    public String getSubmittedBy() { return submittedBy; }
    public Instant getDecidedAt() { return decidedAt; }
    public Instant getCreatedAt() { return createdAt; }
    public Instant getUpdatedAt() { return updatedAt; }
}
