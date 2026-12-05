#!/bin/sh
# Only the local Compose cluster needs automatic setup. Never rotate existing credentials.
set -eu
[ -z "${EXPLICIT_PROVISION_URL:-}" ] || exit 0
umask 077
file=/provision/url
export PGHOST=postgres PGDATABASE=postgres PGUSER=postgres
exists=$(psql -XAt -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_roles WHERE rolname='enterprise_provisioner'")
if [ ! -s "$file" ]; then
  if [ "$exists" != 0 ]; then
    echo 'Existing enterprise_provisioner role. Restore the provision volume or set ENTERPRISE_PROVISION_URL.' >&2
    exit 1
  fi
  password=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
  [ "${#password}" = 64 ]
  printf 'postgres://enterprise_provisioner:%s@postgres:5432/postgres?sslmode=disable\n' "$password" > "$file.tmp"
  chown 10001:10001 "$file.tmp"
  mv "$file.tmp" "$file"
fi
if [ "$exists" = 0 ]; then
  url=$(cat "$file")
  password=${url#postgres://enterprise_provisioner:}
  password=${password%%@*}
  case "$password" in ''|*[!0-9a-f]*) exit 1;; esac
  [ "${#password}" = 64 ]
  # psql encrypts the password locally before sending it to PostgreSQL.
  { printf 'BEGIN;\nCREATE ROLE enterprise_provisioner LOGIN CREATEDB;\n\\password enterprise_provisioner\n%s\n%s\nCOMMIT;\n' "$password" "$password"; } |
    psql -X -v ON_ERROR_STOP=1
fi
