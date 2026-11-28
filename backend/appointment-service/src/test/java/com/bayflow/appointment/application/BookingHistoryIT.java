package com.bayflow.appointment.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.hasSize;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Duration;
import java.time.Instant;
import java.util.UUID;

import javax.sql.DataSource;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataAccessException;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

import com.bayflow.appointment.IntegrationTestBase;
import com.jayway.jsonpath.JsonPath;

/** Each booking's history: every change, who made it and how; never changed afterwards. */
class BookingHistoryIT extends IntegrationTestBase {

    private static final Instant TOMORROW_10AM = Instant.parse("2026-11-17T15:00:00Z");

    private final UUID advisorId = UUID.randomUUID();
    private final RequestPostProcessor advisor = as("SERVICE_ADVISOR", advisorId);
    /** The username {@code as(...)} gives the advisor. */
    private final String advisorName = "service_advisor-" + advisorId.toString().substring(0, 6);

    /** The services' own login (row-level security applies; no owner rights). */
    @Autowired
    private DataSource dataSource;

    @Test
    void everyStepIsRecordedWithWhoDidIt() throws Exception {
        RequestPostProcessor customer = customerWithProfile();
        String id = book(customer, vehicle(customer));
        Instant later = TOMORROW_10AM.plus(Duration.ofHours(3));

        action("confirm").apply(id).andExpect(status().isOk());
        mvc.perform(patch("/api/v1/appointments/" + id + "/reschedule").with(advisor)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"scheduledAt\":\"" + later + "\",\"durationMinutes\":90}"))
                .andExpect(status().isOk());
        action("arrive").apply(id).andExpect(status().isOk());
        mvc.perform(post("/api/v1/appointments/" + id + "/check-in").with(advisor)
                        .contentType(MediaType.APPLICATION_JSON).content("{\"mileage\":12480}"))
                .andExpect(status().isOk());

        history(id)
                .andExpect(jsonPath("$[*].type").value(contains("BOOKED", "CONFIRMED", "RESCHEDULED", "ARRIVED",
                        "CHECKED_IN")))
                .andExpect(jsonPath("$[0].actorKind").value("CUSTOMER"))
                .andExpect(jsonPath("$[0].actor").value("Customer"))
                .andExpect(jsonPath("$[0].to").value(TOMORROW_10AM.toString()))
                .andExpect(jsonPath("$[0].minutes").value(60))
                .andExpect(jsonPath("$[1].actorKind").value("STAFF"))
                .andExpect(jsonPath("$[1].actor").value(advisorName))
                .andExpect(jsonPath("$[2].from").value(TOMORROW_10AM.toString()))
                .andExpect(jsonPath("$[2].to").value(later.toString()))
                .andExpect(jsonPath("$[2].minutes").value(90))
                .andExpect(jsonPath("$[4].mileage").value(12480))
                .andExpect(jsonPath("$[4].reconstructed").value(false));
    }

    @Test
    void aRefusedChangeLeavesNoTraceAndCancellingIsRecorded() throws Exception {
        RequestPostProcessor customer = customerWithProfile();
        String id = book(customer, vehicle(customer));

        // Into the past: refused, so nothing is recorded.
        mvc.perform(patch("/api/v1/appointments/" + id + "/reschedule").with(advisor)
                        .contentType(MediaType.APPLICATION_JSON).content("{\"scheduledAt\":\"2020-01-01T10:00:00Z\"}"))
                .andExpect(status().isBadRequest());
        history(id).andExpect(jsonPath("$", hasSize(1)));

        // The customer cancels in the app.
        mvc.perform(post("/api/v1/appointments/" + id + "/cancel").with(customer)).andExpect(status().isOk());
        history(id).andExpect(jsonPath("$[*].type").value(contains("BOOKED", "CANCELLED")))
                .andExpect(jsonPath("$[1].actorKind").value("CUSTOMER"));
    }

    @Test
    void onlyStaffSeeItAndNobodyCanChangeIt() throws Exception {
        RequestPostProcessor customer = customerWithProfile();
        String id = book(customer, vehicle(customer));

        mvc.perform(get("/api/v1/appointments/" + id + "/history").with(customer)).andExpect(status().isForbidden());
        mvc.perform(get("/api/v1/appointments/" + id + "/history").with(as("MECHANIC", UUID.randomUUID())))
                .andExpect(status().isForbidden());
        // Another workshop's staff: not found.
        mvc.perform(get("/api/v1/appointments/" + id + "/history")
                        .with(as("SERVICE_ADVISOR", UUID.randomUUID(), UUID.randomUUID())))
                .andExpect(status().isNotFound());

        // The services' own database login may add history, never change or remove it.
        JdbcTemplate app = new JdbcTemplate(dataSource);
        assertThatThrownBy(() -> app.update("update bayflow.apt_appointment_events set note = 'changed'"))
                .isInstanceOf(DataAccessException.class)
                // PostgreSQL's own message (Spring's wrapper only names the statement).
                .rootCause().hasMessageContaining("permission denied");
        assertThatThrownBy(() -> app.update("delete from bayflow.apt_appointment_events"))
                .isInstanceOf(DataAccessException.class)
                // PostgreSQL's own message (Spring's wrapper only names the statement).
                .rootCause().hasMessageContaining("permission denied");
    }

    @Test
    void aBookingFromBeforeHistoryWasKeptShowsItsMilestones() throws Exception {
        RequestPostProcessor customer = customerWithProfile();
        String id = book(customer, vehicle(customer));
        action("confirm").apply(id).andExpect(status().isOk());
        // As if made before history was kept.
        ownerJdbc().update("delete from bayflow.apt_appointment_events where appointment_id = ?::uuid", id);

        history(id)
                .andExpect(jsonPath("$[*].type").value(contains("BOOKED", "CONFIRMED")))
                .andExpect(jsonPath("$[0].reconstructed").value(true))
                .andExpect(jsonPath("$[0].actor").doesNotExist())
                .andExpect(jsonPath("$[0].to").value(TOMORROW_10AM.toString()));
        assertThat(ownerJdbc().queryForObject(
                "select count(*) from bayflow.apt_appointment_events where appointment_id = ?::uuid", Integer.class,
                id)).isZero();
    }

    // ---- helpers ------------------------------------------------------------------------------

    private interface Action {
        ResultActions apply(String id) throws Exception;
    }

    private Action action(String name) {
        return id -> mvc.perform(post("/api/v1/appointments/" + id + "/" + name).with(advisor));
    }

    private ResultActions history(String id) throws Exception {
        return mvc.perform(get("/api/v1/appointments/" + id + "/history").with(advisor)).andExpect(status().isOk());
    }

    private RequestPostProcessor customerWithProfile() throws Exception {
        RequestPostProcessor customer = as("CUSTOMER", UUID.randomUUID());
        mvc.perform(post("/api/v1/customers/me").with(customer).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Jane Doe\",\"email\":\"jane@example.com\"}"))
                .andExpect(status().isCreated());
        return customer;
    }

    private String vehicle(RequestPostProcessor customer) throws Exception {
        String vin = ("JH" + UUID.randomUUID().toString().replace("-", "").toUpperCase())
                .replaceAll("[IOQ]", "1").substring(0, 17);
        String body = mvc.perform(post("/api/v1/vehicles").with(customer).contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"vin":"%s","registration":"HIS 1","make":"Honda","model":"Fit","year":2018,
                                 "mileage":12000}
                                """.formatted(vin)))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        return JsonPath.read(body, "$.id");
    }

    private String book(RequestPostProcessor customer, String vehicleId) throws Exception {
        String body = mvc.perform(post("/api/v1/appointments").with(customer).contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"vehicleId":"%s","scheduledAt":"%s","serviceType":"ROUTINE_SERVICE"}
                                """.formatted(vehicleId, TOMORROW_10AM)))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        return JsonPath.read(body, "$.id");
    }
}
