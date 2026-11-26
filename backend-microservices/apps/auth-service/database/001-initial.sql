CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY,
  email varchar(255) NOT NULL UNIQUE,
  password_hash varchar(255) NOT NULL,
  full_name varchar(150) NOT NULL,
  phone varchar(20), date_of_birth date, contact_address varchar(500), avatar_url text,
  google_subject varchar(255) UNIQUE,
  must_change_password boolean NOT NULL DEFAULT false,
  status varchar(20) NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE','INACTIVE','LOCKED')),
  deleted boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_case_key ON users(lower(email));
CREATE TABLE IF NOT EXISTS roles (
  id uuid PRIMARY KEY, code varchar(30) NOT NULL UNIQUE CHECK(code IN ('ADMIN','RESIDENT','MANAGEMENT','ACCOUNTANT','RECEPTIONIST','SECURITY','TECHNICIAN')),
  name varchar(100) NOT NULL, description varchar(500), is_active boolean NOT NULL DEFAULT true
);
CREATE TABLE IF NOT EXISTS user_roles (
  id uuid PRIMARY KEY, user_id uuid NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  role_id uuid NOT NULL REFERENCES roles(id), assigned_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS user_roles_role_idx ON user_roles(role_id);
CREATE TABLE IF NOT EXISTS registration_verifications (
  email varchar(255) PRIMARY KEY, user_id uuid NOT NULL,
  full_name varchar(150) NOT NULL, phone varchar(20), password_hash varchar(255) NOT NULL,
  code_hash varchar(255) NOT NULL, expires_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS refresh_sessions (
  id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id), token_hash varchar(64) NOT NULL,
  credential_version varchar(64), expires_at timestamptz NOT NULL, revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS refresh_sessions_user_idx ON refresh_sessions(user_id,revoked_at);
CREATE TABLE IF NOT EXISTS password_reset_challenges (
  user_id uuid PRIMARY KEY REFERENCES users(id), code_hash varchar(255) NOT NULL,
  expires_at timestamptz NOT NULL, credential_version varchar(64) NOT NULL,
  attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5)
);
CREATE TABLE IF NOT EXISTS processed_events (
  operation_id text PRIMARY KEY, fingerprint varchar(64) NOT NULL,
  processed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS outbox_events (
  event_id uuid PRIMARY KEY, payload jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz, attempts integer NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS outbox_pending ON outbox_events(available_at,created_at) WHERE delivered_at IS NULL;
