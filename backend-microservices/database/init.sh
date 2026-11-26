#!/bin/sh
set -eu
set_owner_password() {
  case "$1" in
    auth) owner_password="${AUTH_DB_PASSWORD:?}" ;;
    residence) owner_password="${RESIDENCE_DB_PASSWORD:?}" ;;
    operations) owner_password="${OPERATIONS_DB_PASSWORD:?}" ;;
    billing) owner_password="${BILLING_DB_PASSWORD:?}" ;;
    communication) owner_password="${COMMUNICATION_DB_PASSWORD:?}" ;;
  esac
}

# Validate all credentials before creating any roles or databases.
for domain in auth residence operations billing communication; do
  set_owner_password "$domain"
  case "$owner_password" in
    *[!a-fA-F0-9]*|'')
      echo "Database owner passwords must use hexadecimal characters." >&2
      exit 1 ;;
  esac
  if [ "$owner_password" = "$POSTGRES_PASSWORD" ]; then
    echo "Database owner password must differ from the administrator." >&2
    exit 1
  fi
  if [ "${#owner_password}" -lt 24 ]; then
    echo "Database owner passwords must contain at least 24 characters." >&2
    exit 1
  fi
  for previous_password in ${created_owner_passwords:-}; do
    if [ "$owner_password" = "$previous_password" ]; then
      echo "Each database owner needs a different password." >&2
      exit 1
    fi
  done
  created_owner_passwords="${created_owner_passwords:-} $owner_password"
done

for domain in auth residence operations billing communication; do
  set_owner_password "$domain"
  psql --username "$POSTGRES_USER" --dbname postgres -v ON_ERROR_STOP=1 -v role="homie_${domain}" -v pass="$owner_password" -v db="homie_core_${domain}" <<'SQL'
CREATE ROLE :"role" LOGIN PASSWORD :'pass';
CREATE DATABASE :"db" OWNER :"role";
REVOKE CONNECT ON DATABASE :"db" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"db" TO :"role";
SQL
done
