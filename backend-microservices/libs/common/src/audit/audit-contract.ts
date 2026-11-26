import {
  createHash,
  createHmac,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';

export interface AuditEvent {
  eventId: string;
  producer: 'legacy-api' | 'api-gateway';
  actor: { id: string; fullName: string; email: string };
  action: string;
  resource: string;
  targetId: string | null;
  path: string;
  statusCode: number;
  metadata: Record<string, unknown>;
  ipAddress: string | null;
  createdAt: string;
}

const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const privateKey =
  /password|passwd|pwd|secret|token|authorization|cookie|otp|verificationcode|resetcode|accesskey|privatekey|apikey|securehash|signature|hash$/i;

/** Bound audit data and redact credentials at every nesting level before persistence. */
export function sanitizeAuditValue(value: unknown, depth = 0): unknown {
  if (depth > 8) return '[TRUNCATED]';
  if (value === null || value === undefined) return null;
  if (typeof value === 'boolean' || typeof value === 'number') return value;
  if (typeof value === 'string') {
    if (
      /\bBearer\s+\S+/i.test(value) ||
      /\beyJ[\w-]+\.[\w-]+\.[\w-]+\b/.test(value)
    )
      return '[REDACTED]';
    // Signed storage/avatar URLs contain credentials even when their object key is harmless.
    // URLSearchParams decodes escaped parameter names before the allow/deny decision.
    for (const match of value.matchAll(/https?:\/\/[^\s<>"']+/gi)) {
      try {
        const url = new URL(match[0]);
        if (
          url.username ||
          url.password ||
          [...url.searchParams.keys()].some((key) => {
            const normalized = key.replace(/[^a-z\d]/gi, '');
            return (
              /^(?:key|code|credential)$/i.test(normalized) ||
              privateKey.test(normalized)
            );
          })
        )
          return '[REDACTED]';
      } catch {
        /* Invalid URLs remain ordinary bounded text. */
      }
    }
    return value.length > 4000 ? value.slice(0, 4000) + '[TRUNCATED]' : value;
  }
  if (Array.isArray(value))
    return value
      .slice(0, 100)
      .map((item) => sanitizeAuditValue(item, depth + 1));
  if (typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .slice(0, 100)
        .map(([key, item]) => {
          const normalized = key.replace(/[^a-z\d]/gi, '');
          return [
            key,
            normalized.toLowerCase() === 'code' || privateKey.test(normalized)
              ? '[REDACTED]'
              : sanitizeAuditValue(item, depth + 1),
          ];
        }),
    );
  return null;
}

export function canonicalAuditPath(path: string): string {
  return path
    .split('?')[0]
    .replace(/^\/api\/micro(?=\/|$)/, '/api')
    .slice(0, 500);
}

export function auditTargetId(path: string, result?: unknown): string | null {
  if (result && typeof result === 'object') {
    const item = result as { id?: unknown; item?: { id?: unknown } };
    const id = item.id ?? item.item?.id;
    if (typeof id === 'string' && id.length <= 100) return id;
  }
  return (
    canonicalAuditPath(path)
      .split('/')
      .reverse()
      .find((segment) => uuid.test(segment)) ?? null
  );
}

export function createAuditEvent(input: {
  producer: AuditEvent['producer'];
  actor: AuditEvent['actor'];
  method: string;
  path: string;
  body?: unknown;
  ipAddress?: string | null;
  eventId?: string;
  createdAt?: string;
}): AuditEvent {
  const path = canonicalAuditPath(input.path),
    segments = path.split('/').filter(Boolean);
  let resource = segments[0] === 'api' ? segments[1] : segments[0];
  if (resource === 'billing' && segments[2]) resource = segments[2];
  const metadata: Record<string, unknown> = { outcome: 'started' };
  if (input.body !== undefined) {
    const sanitized = sanitizeAuditValue(input.body);
    metadata.input =
      JSON.stringify(sanitized).length > 24000
        ? { truncated: true }
        : sanitized;
  }
  return {
    eventId: input.eventId ?? randomUUID(),
    producer: input.producer,
    actor: {
      id: input.actor.id,
      fullName: input.actor.fullName,
      email: input.actor.email,
    },
    action: input.method.toUpperCase(),
    resource: (resource ?? 'unknown').slice(0, 100),
    targetId: auditTargetId(path),
    path,
    statusCode: 0,
    metadata,
    ipAddress: input.ipAddress?.slice(0, 64) ?? null,
    createdAt: input.createdAt ?? new Date().toISOString(),
  };
}

export function completeAuditEvent(
  event: AuditEvent,
  statusCode: number,
  targetId?: string | null,
): AuditEvent {
  return {
    ...event,
    statusCode,
    targetId: targetId ?? event.targetId,
    metadata: {
      ...event.metadata,
      outcome: statusCode === 0 ? 'unknown' : 'responseObserved',
    },
  };
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => [key, canonical(item)]),
    );
  return value;
}

export function auditEventHash(event: AuditEvent): string {
  return createHash('sha256')
    .update(
      JSON.stringify(
        canonical({
          ...event,
          targetId: event.targetId ?? null,
          ipAddress: event.ipAddress ?? null,
          createdAt: new Date(event.createdAt).toISOString(),
          metadata: sanitizeAuditValue(event.metadata ?? {}),
        }),
      ),
    )
    .digest('hex');
}

export function gatewayAuditSignature(
  eventId: string,
  method: string,
  path: string,
  secret: string,
): string {
  return createHmac('sha256', secret)
    .update(
      `homie:audit-gateway:v1\n${eventId}\n${method.toUpperCase()}\n${canonicalAuditPath(path)}`,
    )
    .digest('hex');
}

export function isGatewayAuditCapture(
  headers: Record<string, string | string[] | undefined>,
  method: string,
  path: string,
  secret: string,
): boolean {
  const eventId = headers['x-audit-gateway-event'],
    signature = headers['x-audit-gateway-signature'];
  if (
    typeof eventId !== 'string' ||
    !uuid.test(eventId) ||
    typeof signature !== 'string' ||
    !/^[a-f\d]{64}$/.test(signature)
  )
    return false;
  return timingSafeEqual(
    Buffer.from(signature),
    Buffer.from(gatewayAuditSignature(eventId, method, path, secret)),
  );
}
