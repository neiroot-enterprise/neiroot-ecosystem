-- +goose Up
ALTER SCHEMA company RENAME TO ecosystem;

-- +goose Down
ALTER SCHEMA ecosystem RENAME TO company;
