package com.bayflow.workshop.api;

import java.util.UUID;

import jakarta.validation.Valid;

import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import com.bayflow.security.CurrentUser;
import com.bayflow.security.TenantContext;
import com.bayflow.workshop.api.WorkshopDtos.AssignRequest;
import com.bayflow.workshop.api.WorkshopDtos.FindingRequest;
import com.bayflow.workshop.api.WorkshopDtos.JobCardResponse;
import com.bayflow.workshop.api.WorkshopDtos.JobCardSummary;
import com.bayflow.workshop.api.WorkshopDtos.LabourRequest;
import com.bayflow.workshop.api.WorkshopDtos.OpenJobCardRequest;
import com.bayflow.workshop.api.WorkshopDtos.PageResponse;
import com.bayflow.workshop.api.WorkshopDtos.PartRequest;
import com.bayflow.workshop.api.WorkshopDtos.RecommendationRequest;
import com.bayflow.workshop.api.WorkshopDtos.WorkLogRequest;
import com.bayflow.workshop.api.WorkshopDtos.WorkRequest;
import com.bayflow.workshop.application.ApiException;
import com.bayflow.workshop.application.JobCardService.OpenResult;
import com.bayflow.workshop.application.JobCardService;
import com.bayflow.workshop.domain.JobCard;
import com.bayflow.workshop.domain.JobCardStatus;
import com.bayflow.workshop.estimates.EstimateLinks;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;

@RestController
@RequestMapping("/api/v1/job-cards")
@SecurityRequirement(name = "bearerAuth")
@Tag(name = "Job cards")
public class JobCardController {

    private final JobCardService jobCards;
    private final EstimateLinks estimateLinks;

    public JobCardController(JobCardService jobCards, EstimateLinks estimateLinks) {
        this.jobCards = jobCards;
        this.estimateLinks = estimateLinks;
    }

    @PostMapping
    @PreAuthorize("hasAnyRole('SYSTEM', 'SERVICE_ADVISOR')")
    @Operation(summary = "Open the job card for a checked-in appointment",
            description = "Idempotent on appointmentId: 201 when created, 200 with the existing card on a repeat.")
    public ResponseEntity<JobCardResponse> open(@Valid @RequestBody OpenJobCardRequest request,
            Authentication auth) {
        CurrentUser user = CurrentUser.from(auth);
        // A SYSTEM token has no workshop, so appointment-service names it in the request. A user's
        // own token decides for them; a tenantId they send is ignored.
        UUID tenant = user.isSystem() ? request.tenantId() : user.tenantId();
        if (tenant == null) {
            throw ApiException.badRequest("tenant-required", "Name the workshop (tenantId) to open a job card.");
        }
        OpenResult result = TenantContext.call(tenant, () -> {
            try {
                return jobCards.open(request.toCommand());
            } catch (DataIntegrityViolationException raceLost) {
                // A concurrent request created it first; return that card.
                JobCard existing = jobCards.findByAppointment(request.appointmentId()).orElseThrow(() -> raceLost);
                return new OpenResult(existing, false);
            }
        });
        return ResponseEntity.status(result.created() ? HttpStatus.CREATED : HttpStatus.OK)
                .body(response(result.jobCard()));
    }

    @GetMapping
    @PreAuthorize("hasAnyRole('CUSTOMER', 'SERVICE_ADVISOR', 'MECHANIC', 'ADMIN')")
    @Operation(summary = "List job cards, newest first (customers see their own)",
            description = "estimates=true: only quick estimates whose car hasn't come in; false: only cars at "
                    + "the shop. Mechanics only ever see cars at the shop. assigned: me, none (unassigned) or "
                    + "a mechanic's id.")
    public PageResponse<JobCardSummary> list(@RequestParam(required = false) JobCardStatus status,
            @RequestParam(required = false) Boolean estimates, @RequestParam(required = false) String assigned,
            @RequestParam(defaultValue = "0") int page, @RequestParam(defaultValue = "20") int size,
            Authentication auth) {
        return PageResponse.from(jobCards.list(CurrentUser.from(auth), status, estimates, assigned, Paging.page(page),
                Paging.size(size)), JobCardSummary::from);
    }

    @PostMapping("/{id}/assign")
    @PreAuthorize("hasAnyRole('SERVICE_ADVISOR', 'ADMIN')")
    @Operation(summary = "Give the job to a mechanic at the card's location (they are told in the app)",
            description = "400 not-a-mechanic-here; 409 job-completed.")
    public JobCardResponse assign(@PathVariable UUID id, @Valid @RequestBody AssignRequest request,
            Authentication auth) {
        return response(jobCards.assign(CurrentUser.from(auth), id, request.mechanicId()));
    }

    @PostMapping("/{id}/unassign")
    @PreAuthorize("hasAnyRole('SERVICE_ADVISOR', 'MECHANIC', 'ADMIN')")
    @Operation(summary = "Back to unassigned: the desk, or the assigned mechanic giving it back")
    public JobCardResponse unassign(@PathVariable UUID id, Authentication auth) {
        return response(jobCards.unassign(CurrentUser.from(auth), id));
    }

    @PostMapping("/{id}/take")
    @PreAuthorize("hasRole('MECHANIC')")
    @Operation(summary = "A mechanic takes an unassigned job (409 already-assigned when someone has it)")
    public JobCardResponse take(@PathVariable UUID id, Authentication auth) {
        return response(jobCards.take(CurrentUser.from(auth), id));
    }

    @PostMapping("/{id}/close-estimate")
    @PreAuthorize("hasAnyRole('SERVICE_ADVISOR', 'ADMIN')")
    @Operation(summary = "Close a quick estimate the customer won't go ahead with (declined; before the visit)",
            description = "Also cancel its ESTIMATE appointment. Repeats are harmless.")
    public JobCardResponse closeEstimate(@PathVariable UUID id, Authentication auth) {
        return response(jobCards.closeEstimate(CurrentUser.from(auth), id));
    }

    @GetMapping("/{id}")
    @PreAuthorize("hasAnyRole('CUSTOMER', 'SERVICE_ADVISOR', 'MECHANIC', 'ADMIN')")
    @Operation(summary = "A job card with findings, recommendations and estimates")
    public JobCardResponse get(@PathVariable UUID id, Authentication auth) {
        return response(jobCards.get(CurrentUser.from(auth), id));
    }

    @GetMapping("/by-appointment/{appointmentId}")
    @PreAuthorize("hasAnyRole('CUSTOMER', 'SERVICE_ADVISOR', 'MECHANIC', 'ADMIN')")
    @Operation(summary = "The job card opened for an appointment")
    public JobCardResponse byAppointment(@PathVariable UUID appointmentId, Authentication auth) {
        return response(jobCards.getByAppointment(CurrentUser.from(auth), appointmentId));
    }

    @PostMapping("/{id}/findings")
    @PreAuthorize("hasAnyRole('SERVICE_ADVISOR', 'MECHANIC')")
    @Operation(summary = "Record an inspection finding (OPEN/INSPECTED; the first moves OPEN → INSPECTED)")
    public JobCardResponse addFinding(@PathVariable UUID id, @Valid @RequestBody FindingRequest request,
            Authentication auth) {
        return response(jobCards.addFinding(CurrentUser.from(auth), id, request.description(), request.severity()));
    }

    @PostMapping("/{id}/recommendations")
    @PreAuthorize("hasRole('SERVICE_ADVISOR')")
    @Operation(summary = "Recommend work with a parts and labour estimate (OPEN/INSPECTED)")
    public JobCardResponse addRecommendation(@PathVariable UUID id,
            @Valid @RequestBody RecommendationRequest request) {
        return response(jobCards.addRecommendation(id, request.description(), request.estimatedPartsCost(),
                request.estimatedLabourHours(), request.cannedJobId()));
    }

    @PostMapping("/{id}/submit-for-approval")
    @PreAuthorize("hasRole('SERVICE_ADVISOR')")
    @Operation(summary = "INSPECTED → AWAITING_APPROVAL (or DECLINED when nothing is recommended)",
            description = "Also e-mails the customer a link to approve or decline and sign, when they have an "
                    + "e-mail address (see /estimate-link).")
    public JobCardResponse submit(@PathVariable UUID id, Authentication auth) {
        CurrentUser user = CurrentUser.from(auth);
        JobCard card = jobCards.submitForApproval(user, id);
        if (card.getStatus() == JobCardStatus.AWAITING_APPROVAL) {
            // After the submit has committed: e-mail the customer their approval link (never fails the submit).
            estimateLinks.sendAfterSubmit(user, id);
        }
        return response(card);
    }

    @PostMapping("/{id}/recommendations/{itemId}/approve")
    @PreAuthorize("hasAnyRole('CUSTOMER', 'SERVICE_ADVISOR')")
    @Operation(summary = "Approve one recommendation (customer, or advisor on the customer's behalf)")
    public JobCardResponse approve(@PathVariable UUID id, @PathVariable UUID itemId, Authentication auth) {
        return response(jobCards.decide(CurrentUser.from(auth), id, itemId, true));
    }

    @PostMapping("/{id}/recommendations/{itemId}/decline")
    @PreAuthorize("hasAnyRole('CUSTOMER', 'SERVICE_ADVISOR')")
    @Operation(summary = "Decline one recommendation (customer, or advisor on the customer's behalf)")
    public JobCardResponse decline(@PathVariable UUID id, @PathVariable UUID itemId, Authentication auth) {
        return response(jobCards.decide(CurrentUser.from(auth), id, itemId, false));
    }

    @PostMapping("/{id}/start")
    @PreAuthorize("hasRole('MECHANIC')")
    @Operation(summary = "APPROVED/PARTIALLY_APPROVED → IN_PROGRESS")
    public JobCardResponse start(@PathVariable UUID id, Authentication auth) {
        return response(jobCards.start(CurrentUser.from(auth), id));
    }

    @PostMapping("/{id}/work-logs")
    @PreAuthorize("hasRole('MECHANIC')")
    @Operation(summary = "Log work done on an approved recommendation (IN_PROGRESS)")
    public JobCardResponse logWork(@PathVariable UUID id, @Valid @RequestBody WorkLogRequest request,
            Authentication auth) {
        return response(jobCards.logWork(CurrentUser.from(auth), id, request.recommendationId(),
                request.description()));
    }

    @PostMapping("/{id}/parts")
    @PreAuthorize("hasRole('MECHANIC')")
    @Operation(summary = "Record a part used for an approved recommendation (IN_PROGRESS)")
    public JobCardResponse addPart(@PathVariable UUID id, @Valid @RequestBody PartRequest request,
            Authentication auth) {
        return response(jobCards.addPart(CurrentUser.from(auth), id, request.recommendationId(),
                request.partNumber(), request.name(), request.quantity(), request.unitPrice()));
    }

    @PostMapping("/{id}/labour")
    @PreAuthorize("hasRole('MECHANIC')")
    @Operation(summary = "Record labour hours for an approved recommendation (IN_PROGRESS)",
            description = "hourlyRate is optional and defaults to the workshop labour rate.")
    public JobCardResponse addLabour(@PathVariable UUID id, @Valid @RequestBody LabourRequest request,
            Authentication auth) {
        return response(jobCards.addLabour(CurrentUser.from(auth), id, request.recommendationId(),
                request.hours(), request.hourlyRate()));
    }

    @PostMapping("/{id}/recommendations/{itemId}/work")
    @PreAuthorize("hasRole('MECHANIC')")
    @Operation(summary = "Record several parts and the labour for an approved item at once (IN_PROGRESS)",
            description = "For a canned job's usual parts and hours, as ticked by the mechanic. Labour is at the "
                    + "card's rate. All or nothing.")
    public JobCardResponse addWork(@PathVariable UUID id, @PathVariable UUID itemId,
            @Valid @RequestBody WorkRequest request, Authentication auth) {
        return response(jobCards.addWork(CurrentUser.from(auth), id, itemId, request.parts().stream()
                .map(p -> new JobCardService.WorkPart(p.partNumber(), p.name(), p.quantity(), p.unitPrice()))
                .toList(), request.hours()));
    }

    @PostMapping("/{id}/complete")
    @PreAuthorize("hasAnyRole('SERVICE_ADVISOR', 'MECHANIC')")
    @Operation(summary = "IN_PROGRESS/DECLINED → COMPLETED; calculates totals and writes the service history")
    public JobCardResponse complete(@PathVariable UUID id, Authentication auth) {
        return response(jobCards.complete(CurrentUser.from(auth), id));
    }

    private JobCardResponse response(JobCard card) {
        return JobCardResponse.from(card);
    }
}
