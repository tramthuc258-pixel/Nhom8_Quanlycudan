# Auth Service

Owns normalized `users`, `roles`, `user_roles`, `registration_verifications`,
`refresh_sessions`, and `password_reset_challenges`. `processed_events` protects
repeated Residence side effects; `outbox_events` durably requests device
revocation. There are no source-database connections or identity projections.

Public Auth and staff-account routes retain the existing Flutter contracts.
Credential verification, refresh rotation, OTP attempts, forced password changes,
staff status, and roles are checked against this database. An account has one
role, matching the original schema. Google login remains disabled as in the
existing application; an imported `google_subject` is retained as historical
account data.

Internal routes require `x-internal-token`:

- `POST /api/internal/auth/actor`: `{userId}`; active account, fresh roles, no Residence call.
- `POST /api/internal/auth/users/lookup`: `{ids?,emails?,search?,status?,roleCodes?,includeInactive?}`.
- `POST /api/internal/auth/staff/lookup`: `{roleCodes?,includeInactive?}`.
- `POST /api/internal/auth/roles/ensure-resident`: `{operationId,userId}`; never replaces a staff/admin role.
- `POST /api/internal/auth/profile-effects`: `{operationId,userId,fillPhone?,setPhone?}`.

Directory responses explicitly select public fields and never expose password
hashes, reset challenges, or sessions. Explicit ID/email lookups include inactive
and deleted account summaries for historical composition. Unfiltered lookup
defaults to active, non-deleted accounts.

Public sign-in/profile responses may enrich the apartment label from Residence.
That optional enrichment is separate from token validation and internal actor
lookups, so it does not create an Auth–Residence dependency cycle.

Validation (from the backend workspace):

```powershell
node node_modules/typescript/bin/tsc -p apps/auth-service/tsconfig.app.json
node --env-file=.env.test apps/auth-service/test/auth.integration.mjs
```

The integration test creates and drops a unique schema in an explicitly named
test database. It mocks email and Residence and never calls real providers.
