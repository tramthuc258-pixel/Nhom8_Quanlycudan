# Communication Service

Owns five business tables: `announcements`, `announcement_read_receipts`,
`notifications`, `device_installations`, and `audit_logs`. The two technical
tables are `processed_events` and `push_deliveries`. Users, roles, assignments,
memberships, buildings, and apartments are queried through owner APIs and are
never persisted as reference copies here.

Public announcement, inbox, device, audit, and storage paths retain the Flutter
contracts. Read state and announcement inbox entries are updated in the same
local transaction. Publication and expiry use `announcements.next_delivery_at`
with row locks; a restart resumes due work without a projection service.

Internal routes require `x-internal-token`:

- `POST /api/internal/communication/events`: `{eventId,kind?,...selection,input?}`.
  Notification selection accepts `userId`, `userIds`, `recipientIds`, or a
  `buildingId` with `roles`; `excludeUserIds` is optional. Input is
  `{title,message,type?,referenceType?,referenceId?}`. Operations' flattened
  `{title,body,type,...}` envelope is also accepted.
- `kind: "devices.revoke-user"` accepts `userId` or `userIds`.
- `POST /api/internal/communication/audit/prepare`: `{event: AuditEvent}`.
- `POST /api/internal/communication/audit/complete`: `{eventId,statusCode,targetId?}`.

Event IDs are transactionally deduplicated with a canonical payload hash. Reusing
an ID for another payload is a conflict. Gateway audit intents must commit before
forwarding a write. Completion is immutable; abandoned prepared intents older
than one minute are displayed as unknown. Metadata is sanitized before storage
and again on output to protect historical records.

Push jobs preserve leases, retries, per-device checkpoints, token invalidation,
and minimal notification content. `PUSH_DELIVERY_ENABLED=false` disables worker
delivery during preview/acceptance. `NOTIFICATION_PUSH_ENABLED=true` separately
enables Firebase initialization when the real provider is configured. Storage
keeps private signed URLs and authenticated owner paths; it needs no SQL table.

Migration must preserve existing notifications, read receipts, device timestamps,
and push state. Already delivered announcements must not be republished just
because the service starts. Historical orphan read receipts remain preserved,
so their cross-record reference is intentionally not a SQL foreign key.

Validation (from the backend workspace):

```powershell
node node_modules/typescript/bin/tsc -p apps/communication-service/tsconfig.app.json
node --env-file=.env.test apps/communication-service/test/communication.integration.mjs
node --experimental-vm-modules node_modules/jest/bin/jest.js --runInBand apps/communication-service/test/storage.service.spec.ts
```

The database integration test uses a unique schema in an explicitly named test
database and mocked owner APIs, Firebase, and Storage. It makes no real provider
calls.
