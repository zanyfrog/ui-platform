import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readFile, realpath, unlink } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { appPath, getApp } from './applications.js';
import { spawnNpm } from './npm-process.js';
import { runtimeDir, templatesDir } from './paths.js';

type PreviewUrls = { url: string; apiUrl: string };
interface RunningPreview { child: ChildProcess; uiPort: number; apiPort: number }
interface OwnedPreview {
  key: string;
  launchId: string;
  applicationId?: string;
  controller: AbortController;
  state: 'starting' | 'ready' | 'stopping' | 'blocked';
  ports: number[];
  spawned?: Promise<{ ready: Promise<void> }>;
  ready?: Promise<PreviewUrls>;
  child?: ChildProcess;
  exited?: Promise<void>;
  cleanupAcknowledged?: boolean;
  record?: { file: string; image: string };
  cleanup?: Promise<void>;
  failure?: Error;
}
const loopback = '127.0.0.1';
const previews = new Map<string, RunningPreview>();
const startingPreviews = new Map<string, Promise<PreviewUrls>>();
const ownedPreviews = new Map<string, OwnedPreview>();
const reservedPorts = new Set<number>();
let shuttingDown = false;

const previewPortProbes = new WeakSet<net.Server>();

export function isPreviewPortProbe(server: net.Server): boolean {
  return previewPortProbes.has(server);
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    previewPortProbes.add(server);
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

async function reservePort(entry: OwnedPreview) {
  for (let count = 0; count < 8; count++) {
    const port = await freePort();
    entry.controller.signal.throwIfAborted();
    if (port > 0 && !reservedPorts.has(port)) {
      reservedPorts.add(port);
      entry.ports.push(port);
      return port;
    }
  }
  throw new Error('Could not reserve distinct Preview ports');
}

function available(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const socket = net.createConnection(port, loopback);
    const finish = (clear: boolean) => { socket.destroy(); resolve(clear); };
    socket.setTimeout(500, () => finish(false));
    socket.once('connect', () => finish(false));
    socket.once('error', (error: NodeJS.ErrnoException) => finish(error.code === 'ECONNREFUSED'));
  });
}

function within<T>(work: Promise<T>, ms: number, failure: string): Promise<T> {
  let timer: NodeJS.Timeout;
  const timed = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(failure)), ms); });
  return Promise.race([work, timed]).finally(() => clearTimeout(timer));
}

async function claimOwnership(entry: OwnedPreview, applicationId: string) {
  const directory = path.join(runtimeDir, 'preview-ownership');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  if (await realpath(directory) !== directory) throw new Error('Redirected Preview ownership directory');
  entry.controller.signal.throwIfAborted();
  const file = path.join(directory, entry.key + '.json');
  const image = JSON.stringify({ key: entry.key, applicationId, launchId: entry.launchId, ports: entry.ports });
  const handle = await open(file, 'wx', 0o600).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'EEXIST') throw new Error('Prior Preview ownership requires cleanup review for ' + entry.key);
    throw error;
  });
  entry.record = { file, image };
  try { await handle.writeFile(image); await handle.sync(); } finally { await handle.close(); }
}

function isListeningAt(value: unknown, port: number) {
  if (!value || typeof value !== 'object') return false;
  const address = value as net.AddressInfo;
  return address.address === loopback && address.port === port && address.family === 'IPv4';
}

function endpoints(uiPort: number, apiPort: number): PreviewUrls {
  return { url: 'http://' + loopback + ':' + uiPort, apiUrl: 'http://' + loopback + ':' + apiPort };
}

async function launchOwned(entry: OwnedPreview) {
  const { key, launchId } = entry;
  const signal = entry.controller.signal;
  const app = await checkedApplication(key);
  entry.applicationId = app.appId;
  if (app.template !== 'standard') throw new Error('Local V1 Preview requires a Standard application');
  const cwd = appPath(key);
  const script = path.join(cwd, 'scripts', 'dev.mjs');
  const template = path.join(templatesDir, 'standard', 'files', 'scripts', 'dev.mjs');
  if (await realpath(script) !== script || !(await readFile(script)).equals(await readFile(template))) {
    throw new Error('Local V1 Preview requires the current Standard dev entry point');
  }
  signal.throwIfAborted();
  const uiPort = await reservePort(entry);
  const apiPort = await reservePort(entry);
  await claimOwnership(entry, app.appId);
  signal.throwIfAborted();

  const child = spawn(process.execPath, [script], {
    cwd, stdio: ['ignore', 'inherit', 'inherit', 'ipc'], windowsHide: true,
    env: { ...process.env, UI_PREVIEW_PORT: String(uiPort), APP_API_PORT: String(apiPort), UI_APP_BASE: '/' + key + '/',
      UI_PLATFORM_PREVIEW_LAUNCH: JSON.stringify({ key, applicationId: app.appId, launchId }) },
  });
  entry.child = child;
  entry.exited = new Promise<void>(resolve => child.once('close', () => resolve()));
  const ready = new Promise<void>((resolve, reject) => {
    const cancel = () => reject(signal.reason);
    signal.addEventListener('abort', cancel, { once: true });
    child.on('error', error => {
      entry.failure = error;
      reject(error);
      signal.removeEventListener('abort', cancel);
    });
    child.once('exit', (code, reason) => {
      reject(new Error('Owned Preview exited: ' + (code ?? reason)));
      signal.removeEventListener('abort', cancel);
      if (entry.state === 'ready') {
        void stopOwned(entry).catch(error => console.error('Preview exited with unresolved ownership', key, error));
      }
    });
    child.on('message', (value: unknown) => {
      if (!value || typeof value !== 'object') return;
      const message = value as Record<string, unknown>;
      if (message.launchId !== launchId || message.key !== key || message.applicationId !== app.appId ||
          message.pid !== child.pid || child.pid === undefined) return;
      if (message.type === 'preview-stopped') entry.cleanupAcknowledged = true;
      if (entry.state !== 'starting' || signal.aborted) return;
      if (message.type === 'preview-failed') {
        reject(new Error('Owned Preview startup failed: ' + (message.code === 'EADDRINUSE' ? 'EADDRINUSE' : 'STARTUP_FAILED')));
      } else if (message.type === 'preview-ready') {
        if (isListeningAt(message.ui, uiPort) && isListeningAt(message.api, apiPort)) resolve();
        else reject(new Error('Owned Preview reported unexpected listener addresses'));
      }
    });
  });
  // Return a container so cancellation can await acquisition without waiting for readiness.
  return { ready };
}

function exited(child: ChildProcess) {
  return child.exitCode !== null || child.signalCode !== null;
}

function stopOwned(entry: OwnedPreview): Promise<void> {
  if (entry.cleanup) return entry.cleanup;
  entry.state = 'stopping';
  entry.controller.abort(new Error('Preview startup cancelled'));
  const cleanup = async () => {
    await entry.spawned?.catch(() => undefined);
    const child = entry.child;
    if (child) {
      if (child.connected && !exited(child)) {
        child.send({ type: 'preview-stop', launchId: entry.launchId }, () => {});
      }
      try {
        await within(entry.exited!, 4_000, 'Owned Preview graceful exit timed out');
      } catch {
        // This handle belongs to the actual child. A termination request is not a cleanup receipt.
        if (!exited(child)) child.kill('SIGKILL');
        await within(entry.exited!, 2_000, 'Owned Preview exit could not be confirmed');
      }
      if (child.pid !== undefined && (!exited(child) || !entry.cleanupAcknowledged)) {
        throw new Error('Owned Preview exited without confirmed resource cleanup');
      }
    }
    if (!(await Promise.all(entry.ports.map(available))).every(Boolean)) {
      throw new Error('Preview listener cleanup cannot be established on its reserved ports');
    }
    if (entry.record) {
      const { file, image } = entry.record;
      const item = await lstat(file);
      if (!item.isFile() || item.isSymbolicLink() || item.nlink !== 1 || await realpath(file) !== file ||
          await readFile(file, 'utf8') !== image) throw new Error('Preview ownership record changed');
      await unlink(file);
    }
    for (const port of entry.ports) reservedPorts.delete(port);
    if (ownedPreviews.get(entry.key) === entry) ownedPreviews.delete(entry.key);
  };
  entry.cleanup = cleanup().catch((error: Error) => {
    entry.state = 'blocked';
    entry.failure = error;
    throw error;
  }).finally(() => { entry.cleanup = undefined; });
  return entry.cleanup;
}

function ensureOwnedPreview(key: string): Promise<PreviewUrls> {
  if (shuttingDown) throw new Error('Preview supervisor is shutting down');
  const prior = ownedPreviews.get(key);
  if (prior) {
    if (prior.state === 'starting') return prior.ready!;
    if (prior.state === 'ready' && prior.child?.connected && !exited(prior.child)) {
      return checkedApplication(key).then(async app => {
        if (app.appId !== prior.applicationId) {
          await stopOwned(prior);
          throw new Error('Preview application identity changed');
        }
        if (prior.state !== 'ready' || !prior.child?.connected || exited(prior.child)) {
          throw new Error('Preview is no longer ready');
        }
        return endpoints(prior.ports[0], prior.ports[1]);
      });
    }
    if (prior.state === 'ready') void stopOwned(prior).catch(error => console.error('Preview cleanup failed', key, error));
    throw new Error('Preview restart blocked pending verified cleanup for ' + key, { cause: prior.failure });
  }
  const entry: OwnedPreview = { key, launchId: randomUUID(), controller: new AbortController(), state: 'starting', ports: [] };
  ownedPreviews.set(key, entry);
  entry.spawned = launchOwned(entry);
  entry.ready = entry.spawned.then(async ({ ready }) => {
    await within(ready, 15_000, 'Owned Preview readiness timed out');
    if ((await checkedApplication(key)).appId !== entry.applicationId) throw new Error('Preview application identity changed');
    entry.controller.signal.throwIfAborted();
    if (!entry.child?.connected || exited(entry.child)) throw new Error('Owned Preview exited before readiness');
    entry.state = 'ready';
    return endpoints(entry.ports[0], entry.ports[1]);
  }).catch(async (error: unknown) => {
    try { await stopOwned(entry); }
    catch (cleanup) {
      throw new Error(String(error) + '; cleanup failed: ' + String(cleanup), { cause: cleanup });
    }
    throw error;
  });
  return entry.ready;
}

async function checkedApplication(key: string) {
  const app = await getApp(key);
  if (!app.valid) throw new Error('App is invalid: ' + app.issues.join(', '));
  if (app.status !== 'active') throw new Error('Disabled applications cannot start a normal preview.');
  return app;
}

async function waitFor(url: string, timeoutMs = 15000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try { const response = await fetch(url, { signal: AbortSignal.timeout(Math.max(1, Math.min(1000, end - Date.now()))) }); if (response.ok) return; } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Preview did not become ready: ${url}`);
}

export async function ensurePreview(key: string): Promise<{ url: string; apiUrl: string }> {
  if (process.env.UI_PLATFORM_LOCAL_V1 === '1') return ensureOwnedPreview(key);
  await checkedApplication(key);
  const existing = previews.get(key);
  if (existing && !existing.child.killed) {
    return { url: `http://127.0.0.1:${existing.uiPort}`, apiUrl: `http://127.0.0.1:${existing.apiPort}` };
  }
  const starting = startingPreviews.get(key);
  if (starting) return starting;

  const started = startPreview(key);
  startingPreviews.set(key, started);
  try {
    return await started;
  } finally {
    startingPreviews.delete(key);
  }
}

async function startPreview(key: string): Promise<{ url: string; apiUrl: string }> {
  const uiPort = await freePort();
  const apiPort = await freePort();
  const child = spawnNpm(['run', 'dev'], {
    cwd: appPath(key),
    stdio: 'inherit',
    env: { ...process.env, UI_PREVIEW_PORT: String(uiPort), APP_API_PORT: String(apiPort), UI_APP_BASE: `/${key}/` },
  });
  previews.set(key, { child, uiPort, apiPort });
  child.once('exit', () => previews.delete(key));
  await Promise.race([
    waitFor(`http://127.0.0.1:${uiPort}`),
    new Promise<never>((_, reject) => child.once('exit', (code, signal) => reject(new Error(`Preview exited before becoming ready${code === null ? '' : ` with code ${code}`}${signal ? ` (${signal})` : ''}.`)))),
  ]);
  return { url: `http://127.0.0.1:${uiPort}`, apiUrl: `http://127.0.0.1:${apiPort}` };
}

export async function stopPreview(key: string): Promise<void> {
  const owned = ownedPreviews.get(key);
  if (owned) return stopOwned(owned);
  const running = previews.get(key);
  previews.delete(key);
  if (!running || running.child.exitCode !== null || running.child.signalCode !== null) return;
  if (process.platform === 'win32' && running.child.pid) {
    await new Promise<void>(resolve => {
      const stop = spawn('taskkill', ['/PID', String(running.child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      stop.once('error', () => { running.child.kill('SIGTERM'); resolve(); }); stop.once('exit', () => resolve());
    });
  } else running.child.kill('SIGTERM');
}

export async function stopAllPreviews(): Promise<void> {
  shuttingDown = true;
  const results = await Promise.allSettled([...ownedPreviews.keys(), ...previews.keys()].map(key => stopPreview(key)));
  const failures = results.filter(result => result.status === 'rejected');
  if (failures.length) throw new AggregateError(failures.map(result => result.reason),
    'Preview shutdown could not be verified: ' + failures.map(result => String(result.reason)).join('; '));
}
