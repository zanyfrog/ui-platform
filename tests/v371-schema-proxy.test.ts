import { expect, it } from 'vitest';
import { createServer } from 'node:http';
import { createApplicationDataProxy } from '../src/server/application-data-proxy.js';

it('forwards schema intent only through the authenticated same-origin development proxy', async () => {
  let calls = 0;
  const host = createServer(async (request, response) => {
    calls++;
    expect(request.url).toBe('/schema');
    expect(request.headers.authorization).toMatch(/^Bearer v1\./);
    const chunks: Buffer[] = []; for await (const chunk of request) chunks.push(Buffer.from(chunk));
    expect(JSON.parse(Buffer.concat(chunks).toString())).toEqual({ datasetId: 'data', fieldIds: ['field'] });
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ fields: [{ id: 'field', key: 'name' }] }));
  });
  await new Promise<void>(resolve => host.listen(0, '127.0.0.1', resolve));
  const hostPort = (host.address() as { port: number }).port;
  const origin = 'http://127.0.0.1:5274';
  const proxy = createApplicationDataProxy({ enabled: true, environment: 'development', protectedHostUrl: `http://127.0.0.1:${hostPort}/`, v1Identity: { resolveUser: request => request.headers.cookie === 'session=ok' ? 'user' : null, trustedUiServerKey: 'x'.repeat(32), applicationId: 'app', authorityId: 'authority', policyDigest: () => 'revision', origins: [origin] } });
  const server = createServer((request, response) => { void proxy(request, response).then(handled => { if (!handled) response.writeHead(404).end(); }); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  const send = (headers: Record<string, string>) => fetch(`http://127.0.0.1:${port}/api/application-data/schema`, { method: 'POST', headers, body: JSON.stringify({ datasetId: 'data', fieldIds: ['field'] }) });
  try {
    expect((await send({ origin, cookie: 'session=ok' })).status).toBe(200);
    expect((await send({ origin, cookie: '' })).status).toBe(401);
    expect((await send({ origin: 'http://foreign', cookie: 'session=ok' })).status).toBe(403);
    expect((await send({ origin, cookie: 'session=ok', authorization: 'Bearer forged' })).status).toBe(403);
    expect(calls).toBe(1);
  } finally {
    await Promise.all([new Promise<void>(resolve => server.close(() => resolve())), new Promise<void>(resolve => host.close(() => resolve()))]);
  }
});
