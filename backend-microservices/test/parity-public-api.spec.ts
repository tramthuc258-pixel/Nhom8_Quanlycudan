import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import ts from 'typescript';
import type { Request, Response as ExpressResponse } from 'express';
import baseline from './parity-routes-baseline.json';
import dtoBaseline from './parity-dto-baseline.json';
import { ProxyService } from '../apps/api-gateway/src/proxy.service';
import type { GatewayAuditJournal } from '../apps/api-gateway/src/gateway-audit.service';
import { resolveTarget } from '../apps/api-gateway/src/route-table';

interface Route { method: string; path: string; status: number }
function canonical(path: string): string {
  return path.replace(/^\/api\/micro(?=\/|$)/, '/api').replace(/^\/api\/billing(?=\/|$)/, '/api').replace(/:[^/]+/g, ':param');
}
function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => entry.isDirectory()
    ? ['generated', 'test'].includes(entry.name) ? [] : sources(join(dir, entry.name))
    : entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts') ? [join(dir, entry.name)] : []);
}
function paths(node: ts.Node | undefined): string[] {
  if (!node) return [''];
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return [node.text];
  if (ts.isArrayLiteralExpression(node)) return node.elements.flatMap(paths);
  throw new Error('Dynamic Controller path requires an explicit parity contract.');
}
function extractRoutes(): Route[] {
  const routes: Route[] = [];
  for (const file of sources(resolve('apps'))) {
    const ast = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    for (const node of ast.statements) {
      if (!ts.isClassDeclaration(node)) continue;
      const controller = ts.getDecorators(node)?.map((d) => d.expression).find((e): e is ts.CallExpression =>
        ts.isCallExpression(e) && e.expression.getText(ast) === 'Controller');
      if (!controller) continue;
      for (const member of node.members) {
        if (!ts.isMethodDeclaration(member)) continue;
        const decorators = ts.getDecorators(member)?.map((d) => d.expression).filter(ts.isCallExpression) ?? [];
        const code = decorators.find((d) => d.expression.getText(ast) === 'HttpCode');
        for (const decorator of decorators) {
          const method = decorator.expression.getText(ast).toUpperCase();
          if (!['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'HEAD'].includes(method)) continue;
          const status = code ? Number(code.arguments[0].getText(ast).replace('HttpStatus.OK', '200').replace('HttpStatus.NO_CONTENT', '204')) : method === 'POST' ? 201 : 200;
          for (const prefix of paths(controller.arguments[0])) for (const suffix of paths(decorator.arguments[0])) {
            routes.push({ method, path: canonical('/api/' + [prefix, suffix].filter(Boolean).join('/')), status });
          }
        }
      }
    }
  }
  return routes;
}

describe('Public contract retained from the previous Homie runtime', () => {
  it('preserves all 117 business method/path/success-status contracts', () => {
    const current = extractRoutes();
    expect(baseline).toHaveLength(117);
    const missing = baseline.filter((old) => !current.some((route) => route.method === old.method &&
      route.path === canonical(old.path) && route.status === old.status));
    expect(missing).toEqual([]);
  });

  it('retains the names and required/optional fields of all 52 public request DTOs', () => {
    const current: { name: string; fields: { name: string; optional: boolean }[] }[] = [];
    for (const file of sources(resolve('apps'))) {
      const ast = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
      for (const node of ast.statements) {
        if (!ts.isClassDeclaration(node) || !node.name?.text.endsWith('Dto')) continue;
        current.push({ name: node.name.text, fields: node.members.filter(ts.isPropertyDeclaration).map((member) => ({
          name: member.name.getText(ast), optional: ts.getDecorators(member)?.some((d) => d.expression.getText(ast).startsWith('IsOptional(')) ?? false,
        })) });
      }
    }
    expect(dtoBaseline).toHaveLength(52);
    expect(dtoBaseline.filter((old) => !current.some((dto) => dto.name === old.name && JSON.stringify(dto.fields) === JSON.stringify(old.fields)))).toEqual([]);
  });

  it('forwards every retained route through canonical and micro aliases without changing query, method or body', async () => {
    const saved = Object.fromEntries(['AUTH', 'RESIDENCE', 'OPERATIONS', 'BILLING', 'COMMUNICATION'].map((name) =>
      [name + '_SERVICE_URL', process.env[name + '_SERVICE_URL']]));
    for (const name of Object.keys(saved)) process.env[name] = 'http://' + name.toLowerCase().replace('_service_url', '') + '.example.invalid';
    const audit = { prepare: jest.fn(async () => undefined), complete: jest.fn(async () => {}) };
    const proxy = new ProxyService(audit as unknown as GatewayAuditJournal);
    const mockedFetch = jest.spyOn(globalThis, 'fetch');
    try {
      for (const route of baseline) {
        const path = route.path.replace(/:[^/]+/g, '00000000-0000-4000-8000-000000000001');
        const aliases = [path, path.replace(/^\/api\//, '/api/micro/')];
        if (path.startsWith('/api/invoices') || path.startsWith('/api/payments/vnpay')) aliases.push(path.replace(/^\/api\//, '/api/micro/billing/'));
        for (const alias of aliases) {
          mockedFetch.mockResolvedValueOnce(new Response(route.status === 204 ? null : JSON.stringify({ id: 'result' }), {
            status: route.status, headers: { 'content-type': 'application/json' },
          }));
          const headers = { authorization: 'Bearer caller-token', 'content-type': 'application/json', 'x-internal-token': 'never-forward-this' };
          const request = { method: route.method, originalUrl: alias + '?scope=mine&search=A%20101', headers,
            body: { retained: true }, header: (name: string) => headers[name as keyof typeof headers] } as unknown as Request;
          const response = { status: jest.fn(), setHeader: jest.fn(), send: jest.fn() };
          response.status.mockReturnValue(response);
          await proxy.forward(request, response as unknown as ExpressResponse);
          const [url, options] = mockedFetch.mock.calls.at(-1)!;
          expect(new URL(String(url)).pathname).toBe(path);
          expect(new URL(String(url)).search).toBe('?scope=mine&search=A%20101');
          expect(options?.method).toBe(route.method);
          expect(new Headers(options?.headers).get('authorization')).toBe('Bearer caller-token');
          expect(new Headers(options?.headers).has('x-internal-token')).toBe(false);
          expect(options?.body).toBe(route.method === 'GET' || route.method === 'HEAD' ? undefined : '{"retained":true}');
          expect(response.status).toHaveBeenCalledWith(route.status);
        }
      }
    } finally {
      mockedFetch.mockRestore();
      for (const [name, value] of Object.entries(saved)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  });

  it('routes staff accounts to Auth and assignments to Residence, while blocking internal/encoded paths', () => {
    expect(resolveTarget('/api/micro/staff-building-assignments/staff')).toContain(':7101');
    expect(resolveTarget('/api/micro/staff-building-assignments/me')).toContain(':7102');
    for (const path of ['/api/internal/auth/actor', '/api/micro/internal/billing/service-links', '/api/auth%2finternal', '/api/auth/%2e%2e/internal']) {
      expect(() => resolveTarget(path)).toThrow();
    }
  });

  it('allows encoded punctuation in query values while rejecting encoded path separators', () => {
    for (const query of ['resource=file%2Fimage', 'search=A%5CB', 'search=A%2E101']) {
      expect(() => resolveTarget('/api/audit-logs?' + query)).not.toThrow();
    }
    expect(() => resolveTarget('/api/audit-logs%2Finternal')).toThrow();
  });
});
