package com.bayflow.appointment.infrastructure;

import static org.assertj.core.api.Assertions.assertThat;

import java.sql.ResultSet;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.List;

import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.ConnectionCallback;

import com.bayflow.appointment.IntegrationTestBase;

/**
 * Customer search can use its trigram indexes (V13). Sequential scans are switched off for the
 * check, so the plan shows whether the indexes match the query at all, whatever the table's size.
 */
class SearchIndexesIT extends IntegrationTestBase {

    /** The search, as the app sends it (EXPLAIN only: nothing runs). */
    private static final String SQL = """
            select c.* from bayflow.apt_customers c
            where lower(c.name) like '%smith%' or lower(c.email) like '%smith%' or c.phone like '%smith%'
            """;

    @Test
    void customerSearchUsesTheTrigramIndexes() {
        String plan = plan();
        assertThat(plan).contains("ix_apt_customers_name_trgm").contains("ix_apt_customers_email_trgm")
                .contains("ix_apt_customers_phone_trgm").doesNotContain("Seq Scan");
    }

    /** Its plan, with sequential scans off: what the indexes can serve. */
    private static String plan() {
        return ownerJdbc().execute((ConnectionCallback<String>) connection -> {
            List<String> lines = new ArrayList<>();
            try (Statement statement = connection.createStatement()) {
                statement.execute("set enable_seqscan = off");
                try (ResultSet rs = statement.executeQuery("explain " + SQL)) {
                    while (rs.next()) {
                        lines.add(rs.getString(1));
                    }
                }
                statement.execute("reset enable_seqscan");
            }
            return String.join("\n", lines);
        });
    }
}
