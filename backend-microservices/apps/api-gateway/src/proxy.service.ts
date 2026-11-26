import {
  BadGatewayException,
  NotFoundException,
  Injectable,
  PayloadTooLargeException,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { resolveTarget } from "./route-table";
import { GatewayAuditJournal } from "./gateway-audit.service";
import {
  auditTargetId,
  gatewayAuditSignature,
} from "../../../libs/common/src/audit/audit-contract";

const REQUEST_HEADERS_TO_SKIP = new Set([
  "connection",
  "x-internal-token",
  "content-length",
  "host",
  "transfer-encoding",
  "x-push-directory-token",
  "x-billing-connector-token",
  "x-amenity-connector-token",
  "x-auth-connector-token",
  "x-security-connector-token",
  "x-resident-connector-token",
  "x-announcement-connector-token",
  "x-housing-connector-token",
  "x-personnel-connector-token",
  "x-residence-registry-connector-token",
  "x-audit-connector-token",
  "x-notification-connector-token",
  "x-audit-gateway-event",
  "x-audit-gateway-signature",
]);

@Injectable()
export class ProxyService {
  constructor(private readonly audit: GatewayAuditJournal) {}
  async forward(request: Request, response: Response): Promise<void> {
    const target = resolveTarget(request.originalUrl);
    const event = await this.audit.prepare(request);
    const upstreamPath = request.originalUrl.replace(/^\/api\/micro(?=\/|$)/,'/api').replace(/^\/api\/billing(?=\/|$)/,'/api');
    const url = new URL(upstreamPath, target);
    if(url.origin!==new URL(target).origin)throw new NotFoundException();
    const headers = new Headers();

    for (const [name, rawValue] of Object.entries(request.headers)) {
      if (REQUEST_HEADERS_TO_SKIP.has(name) || rawValue === undefined) continue;
      const value = Array.isArray(rawValue) ? rawValue.join(",") : rawValue;
      headers.set(name, value);
    }

    const hasBody = request.method !== "GET" && request.method !== "HEAD";
    const multipart = request
      .header("content-type")
      ?.toLowerCase()
      .startsWith("multipart/form-data");
    let body: string | Uint8Array<ArrayBuffer> | undefined;
    if (hasBody && multipart) {
      try {
        // Keep the original multipart boundary and bytes. The storage service
        // enforces the per-file limits; bound the entire envelope here as well.
        const limit = 11 * 1024 * 1024;
        if (Number(request.header("content-length") ?? 0) > limit)
          throw new PayloadTooLargeException();
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const chunk of request) {
          const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          size += bytes.length;
          if (size > limit) throw new PayloadTooLargeException();
          chunks.push(bytes);
        }
        body = new Uint8Array(Buffer.concat(chunks));
      } catch (error) {
        await this.audit.complete(
          event,
          error instanceof PayloadTooLargeException ? 413 : 400,
        );
        throw error;
      }
    } else if (hasBody) {
      body = request
        .header("content-type")
        ?.startsWith("application/x-www-form-urlencoded")
        ? new URLSearchParams(request.body ?? {}).toString()
        : JSON.stringify(request.body ?? {});
    }
    if (hasBody && !headers.has("content-type")) {
      headers.set("content-type", "application/json");
    }
    if (event) {
      headers.set("x-audit-gateway-event", event.eventId);
      headers.set(
        "x-audit-gateway-signature",
        gatewayAuditSignature(
          event.eventId,
          request.method,
          request.originalUrl,
          process.env.JWT_SECRET!,
        ),
      );
    }
    let upstream: globalThis.Response, bytes: Buffer;
    try {
      upstream = await fetch(url, {
        method: request.method,
        headers,
        body,
        redirect: "manual",
        signal: AbortSignal.timeout(multipart ? 150000 : 30000),
      });
      bytes = Buffer.from(await upstream.arrayBuffer());
    } catch (error) {
      await this.audit.complete(event, 0).catch(() => {});
      throw new BadGatewayException({
        message: "Không thể kết nối dịch vụ phía sau API Gateway.",

      });
    }
    let result: unknown;
    if (upstream.headers.get("content-type")?.includes("json"))
      try {
        result = JSON.parse(bytes.toString());
      } catch {}
    await this.audit.complete(
      event,
      upstream.status,
      auditTargetId(request.originalUrl, result),
    );
    response.status(upstream.status);
    upstream.headers.forEach((value, name) => {
      if (
        !["transfer-encoding", "content-encoding", "content-length"].includes(
          name,
        )
      )
        response.setHeader(name, value);
    });
    response.send(bytes);
  }
}
