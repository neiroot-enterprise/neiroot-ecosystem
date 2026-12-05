#!/bin/sh
# Run from the repository root for an existing local Compose realm.
# Keycloak skips realm imports once the realm exists.
set -eu
idle=$(node -p "require('./infra/keycloak/realm-template.json').ssoSessionIdleTimeout")
maximum=$(node -p "require('./infra/keycloak/realm-template.json').ssoSessionMaxLifespan")
docker compose exec -T keycloak sh -eu -c '
  umask 077
  config=$(mktemp -d)
  trap '\''rm -r "$config"'\'' EXIT
  admin=/opt/keycloak/bin/kcadm.sh
  "$admin" config credentials --config "$config/session" --server http://localhost:8080/auth \
    --realm master --user "$KC_BOOTSTRAP_ADMIN_USERNAME" --password "$KC_BOOTSTRAP_ADMIN_PASSWORD"
  "$admin" update realms/neiroot --config "$config/session" --no-merge \
    -s "ssoSessionIdleTimeout=$1" -s "ssoSessionMaxLifespan=$2"
  "$admin" get realms/neiroot --config "$config/session" --fields ssoSessionIdleTimeout,ssoSessionMaxLifespan
' sh "$idle" "$maximum"
