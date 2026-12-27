import type { IncomingMessage, ServerResponse } from 'node:http';
import { createHmac, randomBytes } from 'node:crypto';

export interface ApplicationDataProxyConfig { enabled: boolean; environment: string; protectedHostUrl?: string;
  /** Server-owned Dataset selection, after session/origin admission and bounded body parsing. */
  selectTarget?: (path: string, intent: unknown) => { hostUrl: string; trustedUiServerKey: string };
  /** Trusted host adapter may narrow intent; it cannot supply actor or grants. */
  prepareIntent?: (path: string, intent: unknown) => unknown;
  /** Admission bound to a saved normal Preview, after parsing its bounded intent. */
  admitIntent?: (path: string, intent: unknown) => Promise<boolean>;
  v1Identity?: { resolveUser(request: IncomingMessage): string | null; trustedUiServerKey: string;
    applicationId: string; authorityId: string; policyDigest(): string; origins: string[] } }

/** Only transports Dataset intent to the existing protected host. It never supplies an actor or evaluates policy. */
export function createApplicationDataProxy(config: ApplicationDataProxyConfig) {
  if (config.v1Identity && (config.environment !== 'development' || config.v1Identity.trustedUiServerKey.length < 32 ||
      !config.v1Identity.applicationId || !config.v1Identity.authorityId || !config.v1Identity.origins.length))
    throw new Error('V1_DATA_IDENTITY_INVALID');
  let target: URL | undefined;
  if (config.enabled && config.environment === 'development' && config.protectedHostUrl) {
    const parsed = new URL(config.protectedHostUrl);
    if (parsed.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(parsed.hostname) || parsed.username || parsed.password ||
        parsed.pathname !== '/' || parsed.search || parsed.hash) throw new Error('APPLICATION_DATA_HOST_INVALID');
    target = parsed;
  }
  return async (request: IncomingMessage, response: ServerResponse): Promise<boolean> => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    const eligibility = url.pathname === '/api/application-data/record-eligibility';
    const schema = url.pathname === '/api/application-data/schema';
    if (!eligibility && !schema && !['/api/application-data/queries', '/api/application-data/operations', '/api/application-data/workflows'].includes(url.pathname)) return false;
    if (eligibility || schema) response.setHeader('cache-control', 'no-store');
    if (eligibility && !config.v1Identity) { response.writeHead(404).end(); return true; }
    if (config.environment !== 'development' || !config.enabled) { response.writeHead(404).end(); return true; }
    if (!target && !config.selectTarget) { response.writeHead(503, { 'content-type': 'application/json' }).end(JSON.stringify({ code: 'APPLICATION_DATA_UNAVAILABLE' })); return true; }
    if (request.method !== 'POST' || url.search) { response.writeHead(403).end(); return true; }
    let authorization = request.headers.authorization;
    let v1UserId: string | null = null;
    if (config.v1Identity) {
      if (authorization || typeof request.headers.origin !== 'string' || !config.v1Identity.origins.includes(request.headers.origin)) {
        response.writeHead(403).end(); return true;
      }
      try { v1UserId = config.v1Identity.resolveUser(request); } catch { response.writeHead(403).end(); return true; }
      if (!v1UserId) { response.writeHead(401).end(); return true; }
    } else if (typeof authorization !== 'string' || !authorization.startsWith('Bearer ')) {
      response.writeHead(403).end(); return true;
    }
    try {
      const chunks: Buffer[] = []; let size = 0;
      for await (const chunk of request) {
        const bytes = Buffer.from(chunk); size += bytes.length;
        if (size > (eligibility || schema ? 8192 : 1_000_000)) throw new Error('REQUEST_TOO_LARGE');
        chunks.push(bytes);
      }
      const path = eligibility ? '/record-eligibility' : schema ? '/schema' : url.pathname.endsWith('/queries') ? '/queries' : url.pathname.endsWith('/workflows') ? '/workflows' : '/operations';
      const body = Buffer.concat(chunks);
      const intent = config.selectTarget || config.prepareIntent || config.admitIntent ? JSON.parse(body.toString('utf8')) : undefined;
      if (config.admitIntent && !await config.admitIntent(path, intent)) {
        response.writeHead(403, { 'content-type': 'application/json', 'cache-control': 'no-store' })
          .end(JSON.stringify({ code: 'DEVELOPMENT_SAVED_PREVIEW_DENIED' }));
        return true;
      }
      const selected = config.selectTarget?.(path, intent);
      const destination = selected ? new URL(selected.hostUrl) : target!;
      if (destination.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(destination.hostname) ||
          destination.pathname !== '/' || destination.username || destination.password || destination.search || destination.hash ||
          selected && selected.trustedUiServerKey.length < 32) throw new Error('APPLICATION_DATA_HOST_INVALID');
      if (config.v1Identity && v1UserId) {
        // Recheck after reading a potentially slow request body, then mint one-use authority immediately before forwarding.
        if (config.v1Identity.resolveUser(request) !== v1UserId) throw new Error('V1_SESSION_CHANGED');
        const payload = Buffer.from(JSON.stringify({ userId: v1UserId, applicationId: config.v1Identity.applicationId,
          authorityId: config.v1Identity.authorityId, policyDigest: config.v1Identity.policyDigest(),
          // Windows process clocks can differ by a millisecond. A conservative
          // issuance time shortens the lease; the host still rejects future claims.
          issuedAt: Date.now() - 100, nonce: randomBytes(24).toString('hex') })).toString('base64url');
        const mac = createHmac('sha256', selected?.trustedUiServerKey ?? config.v1Identity.trustedUiServerKey).update(payload).digest('base64url');
        authorization = `Bearer v1.${payload}.${mac}`;
      }
      const intentBytes = config.prepareIntent ? Buffer.from(JSON.stringify(config.prepareIntent(path, intent))) : body;
      const upstream = await fetch(new URL(path, destination), { method: 'POST', ...(eligibility || schema ? { redirect: 'error' as const } : {}),
        // Writes can run after-commit automation before returning, just like explicit Workflows.
        headers: { authorization: authorization!, 'content-type': 'application/json' }, body: intentBytes, signal: AbortSignal.timeout(eligibility || schema || path === '/queries' ? 15_000 : 90_000) });
      const bytes = Buffer.from(await upstream.arrayBuffer());
      if (bytes.length > 1_000_000 || ![200, 401, 403, 404, ...(eligibility || schema ? [503] : [])].includes(upstream.status)) throw new Error('UPSTREAM_UNAVAILABLE');
      if (path === '/operations' && upstream.status === 200) {
        const result = JSON.parse(bytes.toString('utf8'));
        if (result.committed === true && result.success === false) {
          response.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
          response.end(JSON.stringify({ ...result, data: { committed: true, success: true, counts: result.counts },
            afterCommit: { success: false, errors: result.errors ?? [] }, repeatWriteMayDuplicate: true,
            message: 'The data transaction committed. Post-commit execution failed. Repeating the write may duplicate data.' })); return true;
        }
      }
      response.writeHead(upstream.status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      response.end(bytes);
    } catch {
      response.writeHead(503, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      response.end(JSON.stringify({ code: 'APPLICATION_DATA_UNAVAILABLE' }));
    }
    return true;
  };
}
