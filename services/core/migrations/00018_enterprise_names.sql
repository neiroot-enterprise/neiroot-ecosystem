-- +goose Up
-- Match the whitespace accepted by Go strings.Fields, including non-breaking spaces.
CREATE FUNCTION ecosystem.enterprise_name_key(text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
 SELECT lower(btrim(regexp_replace($1, U&'[\0009-\000D\0020\0085\00A0\1680\2000-\200A\2028\2029\202F\205F\3000]+', ' ', 'g')))
$$;

-- An unpublished reservation is not a business. Failed provisioning must not own a name.
CREATE UNIQUE INDEX enterprise_active_name ON ecosystem.enterprise_registry
 (ecosystem_id, ecosystem.enterprise_name_key(name))
 WHERE NOT archived AND schema_version IS NOT NULL;

-- +goose Down
DROP INDEX ecosystem.enterprise_active_name;
DROP FUNCTION ecosystem.enterprise_name_key(text);
