package com.bayflow.workshop.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.hasItem;
import static org.hamcrest.Matchers.not;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentMatchers;
import org.mockito.Mockito;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

import com.bayflow.workshop.IntegrationTestBase;
import com.bayflow.workshop.integration.AuthServiceClient.Mechanic;
import com.jayway.jsonpath.JsonPath;

/**
 * The desk assigns a job card to a mechanic at its location; an unassigned card may be taken by any
 * mechanic; only the assigned mechanic (or the desk) works on an assigned card.
 */
class JobAssignmentIT extends IntegrationTestBase {

    private static final String PROBLEM = "urn:bayflow:problem:";

    private final RequestPostProcessor system = as("SYSTEM", "appointment-service", "appointment-service");
    private final RequestPostProcessor advisor = as("SERVICE_ADVISOR", UUID.randomUUID().toString(), "advisor1");
    private final UUID oneId = UUID.randomUUID();
    private final UUID twoId = UUID.randomUUID();
    private final RequestPostProcessor one = as("MECHANIC", oneId.toString(), "mechanic1");
    private final RequestPostProcessor two = as("MECHANIC", twoId.toString(), "mechanic2");

    @BeforeEach
    void mechanicsHere() {
        Mockito.doReturn(List.of(new Mechanic(oneId, "mechanic1"), new Mechanic(twoId, "mechanic2")))
                .when(authService).mechanics(ArgumentMatchers.any(), ArgumentMatchers.any());
    }

    @Test
    void theDeskAssignsReassignsAndUnassigns() throws Exception {
        String card = opened();

        assign(advisor, card, oneId).andExpect(status().isOk())
                .andExpect(jsonPath("$.assignedTo").value(oneId.toString()))
                .andExpect(jsonPath("$.assignedName").value("mechanic1"))
                .andExpect(jsonPath("$.assignedBy").value("advisor1"))
                .andExpect(jsonPath("$.assignedAt").isNotEmpty());
        assign(advisor, card, twoId).andExpect(status().isOk())
                .andExpect(jsonPath("$.assignedName").value("mechanic2"));
        act(advisor, card, "unassign").andExpect(status().isOk())
                .andExpect(jsonPath("$.assignedTo").doesNotExist())
                .andExpect(jsonPath("$.assignedAt").doesNotExist());
    }

    @Test
    void onlyAMechanicWhoWorksHereCanBeAssigned() throws Exception {
        String card = opened();

        assign(advisor, card, UUID.randomUUID()).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.type").value(PROBLEM + "not-a-mechanic-here"));
        // Mechanics don't assign; they take.
        assign(one, card, oneId).andExpect(status().isForbidden());

        Mockito.doThrow(new IllegalStateException("auth-service down"))
                .when(authService).mechanics(ArgumentMatchers.any(), ArgumentMatchers.any());
        assign(advisor, card, oneId).andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.type").value(PROBLEM + "staff-unavailable"));
    }

    @Test
    void onlyTheAssignedMechanicWorksOnTheJob() throws Exception {
        String card = opened();
        assign(advisor, card, oneId).andExpect(status().isOk());

        finding(two, card).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.type").value(PROBLEM + "assigned-to-someone-else"))
                .andExpect(jsonPath("$.detail").value(org.hamcrest.Matchers.containsString("mechanic1")));
        act(two, card, "unassign").andExpect(status().isForbidden());
        finding(one, card).andExpect(status().isOk());
        // The desk always may.
        finding(advisor, card).andExpect(status().isOk());

        // Given back: anyone may work on it again.
        act(one, card, "unassign").andExpect(status().isOk()).andExpect(jsonPath("$.assignedTo").doesNotExist());
        finding(two, card).andExpect(status().isOk());
    }

    @Test
    void aMechanicTakesAnUnassignedJobOnce() throws Exception {
        String card = opened();

        act(one, card, "take").andExpect(status().isOk())
                .andExpect(jsonPath("$.assignedTo").value(oneId.toString()))
                .andExpect(jsonPath("$.assignedBy").value("mechanic1"));
        // Taking your own job again changes nothing.
        act(one, card, "take").andExpect(status().isOk());
        act(two, card, "take").andExpect(status().isConflict())
                .andExpect(jsonPath("$.type").value(PROBLEM + "already-assigned"))
                .andExpect(jsonPath("$.detail").value("mechanic1 already has this job."));
        // Only mechanics take jobs.
        act(advisor, card, "take").andExpect(status().isForbidden());
    }

    @Test
    void whenTwoMechanicsTakeTheSameJobAtOnceOneGetsIt() throws Exception {
        String card = opened();
        CountDownLatch go = new CountDownLatch(1);
        List<Future<Integer>> results = new ArrayList<>();
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            for (RequestPostProcessor who : List.of(one, two)) {
                results.add(pool.submit(() -> {
                    go.await();
                    return act(who, card, "take").andReturn().getResponse().getStatus();
                }));
            }
            go.countDown();
        }
        List<Integer> statuses = new ArrayList<>();
        for (Future<Integer> result : results) {
            statuses.add(result.get());
        }
        assertThat(statuses).containsExactlyInAnyOrder(200, 409);
    }

    @Test
    void theListFiltersByWhoHasTheJob() throws Exception {
        String mine = opened();
        String free = opened();
        act(one, mine, "take").andExpect(status().isOk());

        list(one, "me").andExpect(jsonPath("$.content[*].id", hasItem(mine)))
                .andExpect(jsonPath("$.content[*].id", not(hasItem(free))));
        list(one, "none").andExpect(jsonPath("$.content[*].id", hasItem(free)))
                .andExpect(jsonPath("$.content[*].id", not(hasItem(mine))))
                .andExpect(jsonPath("$.content[0].assignedTo").doesNotExist());
        list(advisor, oneId.toString()).andExpect(jsonPath("$.content[*].id", hasItem(mine)))
                .andExpect(jsonPath("$.content[*].assignedName", not(hasItem("mechanic2"))));
        mvc.perform(get("/api/v1/job-cards?assigned=someone").with(advisor)).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.type").value(PROBLEM + "invalid-assigned"));
    }

    // ---- helpers -------------------------------------------------------------------------

    private String opened() throws Exception {
        String body = mvc.perform(post("/api/v1/job-cards").with(system).contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"appointmentId":"%s","vehicleId":"%s","vin":"1HGCM82633A004352",
                                 "registration":"ASN 1","customerUserId":null,"customerName":"Asa Signe",
                                 "mileage":1000,"tenantId":"00000000-0000-0000-0000-000000000001"}
                                """.formatted(UUID.randomUUID(), UUID.randomUUID())))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
        return JsonPath.read(body, "$.id");
    }

    private ResultActions assign(RequestPostProcessor who, String card, UUID mechanic) throws Exception {
        return mvc.perform(post("/api/v1/job-cards/" + card + "/assign").with(who)
                .contentType(MediaType.APPLICATION_JSON).content("{\"mechanicId\":\"" + mechanic + "\"}"));
    }

    private ResultActions finding(RequestPostProcessor who, String card) throws Exception {
        return mvc.perform(post("/api/v1/job-cards/" + card + "/findings").with(who)
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"description\":\"Checked\",\"severity\":\"LOW\"}"));
    }

    private ResultActions act(RequestPostProcessor who, String card, String action) throws Exception {
        return mvc.perform(post("/api/v1/job-cards/" + card + "/" + action).with(who));
    }

    private ResultActions list(RequestPostProcessor who, String assigned) throws Exception {
        return mvc.perform(get("/api/v1/job-cards?size=100&assigned=" + assigned).with(who))
                .andExpect(status().isOk());
    }
}
