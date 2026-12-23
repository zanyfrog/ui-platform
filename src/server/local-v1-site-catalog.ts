import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteJson } from './json-files.js';

type Site = Readonly<{ applicationId: string; applicationKey: string; phase: 'pending' | 'active' }>;
type Catalog = Readonly<{ formatVersion: 1; customerId: string; revision: number; sites: readonly Site[] }>;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const siteKey = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const reserved = new Set(['api', 'assets', 'node_modules', 'packages', 'src', 'con', 'prn', 'aux', 'nul',
  'com1', 'com2', 'com3', 'com4', 'com5', 'com6', 'com7', 'com8', 'com9',
  'lpt1', 'lpt2', 'lpt3', 'lpt4', 'lpt5', 'lpt6', 'lpt7', 'lpt8', 'lpt9']);

function refuse(code: string, status = 409): never {
  throw Object.assign(new Error(code), { code, status });
}

function assertKey(key: string) {
  if (!siteKey.test(key) || reserved.has(key) || key.length > 63) refuse('LOCAL_V1_SITE_KEY_INVALID', 422);
}

async function plainPath(location: string, directory: boolean): Promise<void> {
  for (let current = location; ; current = path.dirname(current)) {
    const stat = await lstat(current);
    const expectDirectory = directory || current !== location;
    if (stat.isSymbolicLink() || (await realpath(current)) !== current ||
        (expectDirectory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1)) {
      refuse('LOCAL_V1_UNSAFE_PATH');
    }
    if (path.dirname(current) === current) return;
  }
}

function validCatalog(value: Catalog): Catalog {
  if (!value || Object.keys(value).length !== 4 || value.formatVersion !== 1 ||
      !uuid.test(value.customerId) || !Number.isSafeInteger(value.revision) || value.revision < 0 ||
      !Array.isArray(value.sites)) refuse('LOCAL_V1_CATALOG_INVALID');
  const keys = new Set<string>();
  const identities = new Set([value.customerId]);
  for (const site of value.sites) {
    if (!site || Object.keys(site).length !== 3 || !uuid.test(site.applicationId) ||
        (site.phase !== 'active' && site.phase !== 'pending')) refuse('LOCAL_V1_CATALOG_INVALID');
    assertKey(site.applicationKey);
    const key = site.applicationKey.toLowerCase();
    if (keys.has(key) || identities.has(site.applicationId)) refuse('LOCAL_V1_CATALOG_INVALID');
    keys.add(key);
    identities.add(site.applicationId);
  }
  return value;
}

export class LocalV1SiteCatalog {
  private writes: Promise<unknown> = Promise.resolve();

  private constructor(private readonly file: string, private readonly apps: string) {}

  static async open(runtime: string, apps: string, initialize: boolean,
    internalFixture?: Pick<Site, 'applicationKey' | 'applicationId'>): Promise<LocalV1SiteCatalog> {
    await plainPath(runtime, true);
    await plainPath(apps, true);
    const directory = path.join(runtime, 'local-v1');
    const file = path.join(directory, 'sites.json');
    if (initialize) {
      if ((await readdir(apps)).length || (await readdir(runtime)).length) refuse('LOCAL_V1_INITIALIZATION_REQUIRES_EMPTY_ROOTS');
      await mkdir(directory);
      await atomicWriteJson(file, { formatVersion: 1, customerId: randomUUID(), revision: 0, sites: [] });
    }
    const catalog = new LocalV1SiteCatalog(file, apps);
    const current = await catalog.read();
    const known = new Set(current.sites.map(site => site.applicationKey));
    for (const entry of await readdir(apps, { withFileTypes: true })) {
      if (internalFixture && entry.name === internalFixture.applicationKey) {
        await catalog.manifestOwner({ ...internalFixture, phase: 'active' });
        continue;
      }
      if (!entry.name.startsWith('.creating-') && (!entry.isDirectory() || !known.has(entry.name))) {
        refuse('LOCAL_V1_UNREGISTERED_APPLICATION_PATH');
      }
    }
    for (const site of current.sites) {
      if (site.phase === 'active') await catalog.manifestOwner(site);
    }
    return catalog;
  }

  private async read(): Promise<Catalog> {
    await plainPath(this.file, false);
    return validCatalog(JSON.parse(await readFile(this.file, 'utf8')));
  }

  private update<T>(action: () => Promise<T>): Promise<T> {
    const operation = this.writes.then(action);
    this.writes = operation.catch(() => undefined);
    return operation;
  }

  private async save(current: Catalog, sites: readonly Site[]) {
    if (JSON.stringify(current) !== JSON.stringify(await this.read())) refuse('LOCAL_V1_CATALOG_CHANGED');
    await atomicWriteJson(this.file, validCatalog({ ...current, revision: current.revision + 1, sites }));
  }

  async find(key: string): Promise<Site | undefined> {
    return (await this.read()).sites.find(site => site.applicationKey === key);
  }

  async activeKeys(): Promise<string[]> {
    return (await this.read()).sites.filter(site => site.phase === 'active').map(site => site.applicationKey);
  }

  async manifestOwner(site: Site): Promise<string> {
    const file = path.join(this.apps, site.applicationKey, 'app.manifest.json');
    await plainPath(file, false);
    const applicationId: unknown = JSON.parse(await readFile(file, 'utf8')).appId;
    if (applicationId !== site.applicationId) refuse('LOCAL_V1_APPLICATION_OWNER_CHANGED');
    return applicationId;
  }

  reserve(key: string): Promise<Site> {
    return this.update(async () => {
      assertKey(key);
      const current = await this.read();
      if (current.sites.some(site => site.applicationKey.toLowerCase() === key.toLowerCase())) {
        refuse('LOCAL_V1_SITE_KEY_ALREADY_RESERVED');
      }
      await plainPath(this.apps, true);
      if ((await readdir(this.apps)).some(name => name.toLowerCase() === key.toLowerCase())) {
        refuse('LOCAL_V1_SITE_PATH_IN_USE');
      }
      const site = { applicationKey: key, applicationId: randomUUID(), phase: 'pending' } as const;
      await this.save(current, [...current.sites, site]);
      return site;
    });
  }

  discardUnpublished(site: Site): Promise<void> {
    return this.update(async () => {
      const current = await this.read();
      const existing = current.sites.find(item => item.applicationKey === site.applicationKey);
      if (existing?.phase !== 'pending' || existing.applicationId !== site.applicationId) {
        refuse('LOCAL_V1_SITE_INTENT_CHANGED');
      }
      await plainPath(this.apps, true);
      if ((await readdir(this.apps)).some(name => name.toLowerCase() === site.applicationKey.toLowerCase())) {
        refuse('LOCAL_V1_SITE_PATH_IN_USE');
      }
      await this.save(current, current.sites.filter(item => item !== existing));
    });
  }

  activate(site: Site, verifyRegistryAndOnboarding: () => Promise<boolean>): Promise<void> {
    return this.update(async () => {
      const current = await this.read();
      const existing = current.sites.find(item => item.applicationKey === site.applicationKey);
      if (!existing || existing.applicationId !== site.applicationId) refuse('LOCAL_V1_SITE_INTENT_CHANGED');
      await this.manifestOwner(existing);
      if (!await verifyRegistryAndOnboarding()) refuse('LOCAL_V1_ONBOARDING_INCOMPLETE', 403);
      await this.manifestOwner(existing);
      if (existing.phase === 'active') return;
      await this.save(current, current.sites.map(item => item === existing ? { ...item, phase: 'active' } : item));
    });
  }
}

