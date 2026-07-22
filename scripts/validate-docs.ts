import { createApp } from '../src/app.js';
import { openApiSpec } from '../src/config/swagger.js';
import { MockXenaProvider } from '../src/providers/mock-xena.provider.js';

type OpenApiLike = {
  paths: Record<string, Record<string, unknown>>;
  components?: Record<string, Record<string, unknown>>;
};

const expectedPaths = [
  '/health/live',
  '/health/ready',
  '/docs',
  '/openapi.json',
  '/v1/connections/challenge',
  '/v1/connections/verify',
  '/v1/connections/{connectionId}',
  '/v1/connections/{connectionId}/users/{targetUid}',
  '/v1/connections/{connectionId}/balance',
  '/v1/recharges',
  '/v1/recharges/{rechargeId}'
];

const protectedPaths = expectedPaths.filter((path) => path.startsWith('/v1/'));

function fail(message: string): never {
  throw new Error(`docs validation failed: ${message}`);
}

function assert(condition: unknown, message: string): void {
  if (!condition) fail(message);
}

function operationEntries(spec: OpenApiLike): Array<[string, string, Record<string, unknown>]> {
  return Object.entries(spec.paths).flatMap(([path, methods]) =>
    Object.entries(methods)
      .filter(([method]) => ['get', 'post', 'put', 'patch', 'delete'].includes(method))
      .map(([method, operation]) => [path, method, operation as Record<string, unknown>] as [string, string, Record<string, unknown>])
  );
}

function collectRefs(value: unknown, refs = new Set<string>()): Set<string> {
  if (!value || typeof value !== 'object') return refs;
  if (Array.isArray(value)) {
    value.forEach((item) => collectRefs(item, refs));
    return refs;
  }
  for (const [key, child] of Object.entries(value)) {
    if (key === '$ref' && typeof child === 'string') refs.add(child);
    collectRefs(child, refs);
  }
  return refs;
}

function resolveRef(spec: OpenApiLike, ref: string): unknown {
  if (!ref.startsWith('#/')) return undefined;
  return ref
    .slice(2)
    .split('/')
    .reduce<unknown>((current, segment) => {
      if (!current || typeof current !== 'object') return undefined;
      return (current as Record<string, unknown>)[segment];
    }, spec);
}

function expressRoutePatterns(): Set<string> {
  const app = createApp(new MockXenaProvider());
  const patterns = new Set<string>();
  const rootStack = (app as unknown as { _router?: { stack?: Array<Record<string, unknown>> } })._router?.stack ?? [];

  for (const layer of rootStack) {
    const route = layer.route as { path?: string } | undefined;
    if (route?.path) patterns.add(route.path);

    const handle = layer.handle as { stack?: Array<Record<string, unknown>> } | undefined;
    const regexp = String(layer.regexp ?? '');
    const prefix = regexp.includes('v1\\/connections') ? '/v1/connections' : regexp.includes('v1\\/recharges') ? '/v1/recharges' : '';
    if (!prefix || !handle?.stack) continue;
    for (const child of handle.stack) {
      const childRoute = child.route as { path?: string } | undefined;
      if (childRoute?.path) patterns.add(`${prefix}${childRoute.path}`.replace(/\/$/, ''));
    }
  }

  return patterns;
}

function normalizeOpenApiPath(path: string): string {
  return path.replace(/\{connectionId\}/g, ':connectionId').replace(/\{targetUid\}/g, ':targetUid').replace(/\{rechargeId\}/g, ':rechargeId');
}

const spec = openApiSpec as OpenApiLike;
const docText = JSON.stringify(spec);

for (const path of expectedPaths) {
  assert(spec.paths[path], `missing OpenAPI path ${path}`);
}

const operationIds = operationEntries(spec).map(([, , operation]) => operation.operationId);
assert(operationIds.every((id) => typeof id === 'string' && id.length > 0), 'every operation needs operationId');
assert(new Set(operationIds).size === operationIds.length, 'operationIds must be unique');

for (const path of protectedPaths) {
  for (const [, operation] of Object.entries(spec.paths[path])) {
    const security = (operation as { security?: unknown }).security;
    assert(JSON.stringify(security).includes('ClientApiKey'), `${path} must reference ClientApiKey`);
  }
}

const rechargePost = spec.paths['/v1/recharges'].post as { parameters?: unknown[] };
assert(
  JSON.stringify(rechargePost.parameters).includes('IdempotencyKey') && JSON.stringify(spec.components?.parameters).includes('Idempotency-Key'),
  'recharge must document Idempotency-Key'
);

for (const ref of collectRefs(spec)) {
  assert(resolveRef(spec, ref), `unresolved component reference ${ref}`);
}

const registered = expressRoutePatterns();
for (const path of expectedPaths.filter((path) => path.startsWith('/v1/'))) {
  assert(registered.has(normalizeOpenApiPath(path)), `documented route is not registered: ${path}`);
}

for (const path of [...registered].filter((path) => path.startsWith('/v1/'))) {
  const openApiPath = path.replace(/:connectionId/g, '{connectionId}').replace(/:targetUid/g, '{targetUid}').replace(/:rechargeId/g, '{rechargeId}');
  assert(spec.paths[openApiPath], `registered route is not documented: ${path}`);
}

const forbiddenPatterns = [
  /xra_live_[A-Za-z0-9_-]+/,
  /Bearer\s+(?!<client-api-key>)/i,
  /Admin-Token=/i,
  /eyJ[A-Za-z0-9_-]+\./,
  /C:\\Users\\/i,
  /D:\\projects\\/i,
  /xena-secret-token/i
];

for (const pattern of forbiddenPatterns) {
  assert(!pattern.test(docText), `forbidden example content matched ${pattern}`);
}

console.log('docs validation passed');
