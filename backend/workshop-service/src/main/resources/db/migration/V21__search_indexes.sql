-- The invoice search box (number, customer or plate containing what was typed: LIKE '%…%') reads
-- every row without these. Trigram indexes (pg_trgm, part of PostgreSQL; a trusted extension the
-- database owner may create; appointment-service may have created it already) serve such searches.
-- They match InvoiceService.list exactly.
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA ${flyway:defaultSchema};

CREATE INDEX ix_ws_invoices_number_trgm ON ws_invoices USING gin (lower(number) gin_trgm_ops);
CREATE INDEX ix_ws_invoices_customer_trgm ON ws_invoices USING gin (lower(customer_name) gin_trgm_ops);
CREATE INDEX ix_ws_invoices_registration_trgm ON ws_invoices USING gin (lower(registration) gin_trgm_ops);
