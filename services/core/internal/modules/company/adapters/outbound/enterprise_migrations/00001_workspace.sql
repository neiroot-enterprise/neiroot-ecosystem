-- +goose Up
CREATE SCHEMA company;
CREATE TABLE company.ownership (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    enterprise_id uuid NOT NULL UNIQUE,
    issuer text NOT NULL,
    subject text NOT NULL
);
CREATE TABLE company.employees (
    id uuid PRIMARY KEY
);
GRANT USAGE ON SCHEMA company TO core_app;
GRANT SELECT ON company.ownership, company.employees TO core_app;
-- +goose Down
DROP TABLE company.employees, company.ownership;
DROP SCHEMA company;
