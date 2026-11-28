-- Customer search (name, e-mail or phone containing what was typed: LIKE '%…%') reads every row
-- without these. Trigram indexes (pg_trgm, part of PostgreSQL; a trusted extension the database
-- owner may create) serve such "contains" searches. They match CustomerRepository.search exactly.
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA ${flyway:defaultSchema};

CREATE INDEX ix_apt_customers_name_trgm ON apt_customers USING gin (lower(name) gin_trgm_ops);
CREATE INDEX ix_apt_customers_email_trgm ON apt_customers USING gin (lower(email) gin_trgm_ops);
CREATE INDEX ix_apt_customers_phone_trgm ON apt_customers USING gin (phone gin_trgm_ops);
