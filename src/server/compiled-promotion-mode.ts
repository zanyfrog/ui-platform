import path from 'node:path';
import { createReadStream } from 'node:fs';
import { lstat, realpath } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { loadManagedPromotion, verifyManagedPromotionBuilder } from './managed-promotion.js';
import type { AuthenticatePromotion } from './builder-promotion.js';

/** Compiled rehearsal exposes only authenticated discovery and promotion routes. */
export function isPromotionRehearsalRoute(method: string, pathname: string) {
  if (pathname === '/api/development-identity/session') return ['GET', 'POST', 'DELETE'].includes(method);
  if (pathname === '/internal/managed-schema-promotion/authority/v1') return method === 'POST';
  if (method === 'POST') return /^\/api\/apps\/[^/]+\/(?:datasets\/promotion\/[^/]+|builder-workspace\/authorize)$/.test(pathname);
  return method === 'GET' && (['/api/health', '/api/apps', '/api/editor/session', '/api/platform/settings'].includes(pathname) ||
    /^\/api\/apps\/[^/]+(?:\/(?:artifacts(?:\/[^/]+)?|builder-workspace))?$/.test(pathname));
}

export async function prepareCompiledPromotionRehearsal(config: string, port: number, dirs: {
  apps: string; runtime: string; policy: string; assets: string;
}) {
  const root = path.dirname(path.resolve(config));
  if (dirs.apps !== path.join(root, 'apps') || dirs.runtime !== path.join(root, 'runtime') ||
      dirs.policy !== path.join(root, 'builder-policy.sqlite') || !Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error('COMPILED_PROMOTION_REHEARSAL_STORAGE_INVALID');
  }
  const endpoint = 'http://127.0.0.1:' + port;
  await verifyManagedPromotionBuilder(config, endpoint);
  const assets = await realpath(dirs.assets);
  if (assets !== dirs.assets) throw new Error('COMPILED_PROMOTION_REHEARSAL_ASSETS_INVALID');
  const contentTypes: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml' };
  async function serve(req: IncomingMessage, res: ServerResponse, pathname: string) {
    if (req.method !== 'GET' || !(pathname === '/promotion-rehearsal.html' || /^\/assets\/[\w.-]+$/.test(pathname))) return false;
    const file = path.join(assets, pathname.slice(1)), mediaType = contentTypes[path.extname(file)];
    const metadata = mediaType && await lstat(file).catch(() => undefined);
    if (!metadata || !metadata.isFile() || await realpath(file) !== file) {
      res.writeHead(404).end(); return true;
    }
    res.writeHead(200, { 'content-type': mediaType!, 'content-length': metadata.size, 'cache-control': 'no-store',
      'x-content-type-options': 'nosniff' });
    const stream = createReadStream(file);
    stream.on('error', error => res.destroy(error));
    res.on('close', () => stream.destroy());
    stream.pipe(res);
    return true;
  }
  return { load: (authenticate: AuthenticatePromotion) => loadManagedPromotion(config, authenticate, endpoint),
    accepts: isPromotionRehearsalRoute, serve };
}
