import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { LocalV1SiteCatalog } from '../src/server/local-v1-site-catalog.js';
import { VisualArtifactService } from '../src/server/visual-artifacts.js';
import { validateVisualRoleSyntax } from '../src/server/visual-candidate.js';

test('persists separate site identities and fails closed for incomplete or mismatched ownership', async () => {
  const parent = await realpath(process.env.LOCAL_V1_CATALOG_TEST_ROOT ?? '.');
  const root = await mkdtemp(path.join(parent, 'c2-catalog-'));
  const apps = path.join(root, 'apps');
  const runtime = path.join(root, 'runtime');
  await mkdir(apps);
  await mkdir(runtime);
  const file = path.join(runtime, 'local-v1', 'sites.json');
  const catalog = await LocalV1SiteCatalog.open(runtime, apps, true);
  const a = await catalog.reserve('site-a');
  const b = await catalog.reserve('site-b');
  assert.notEqual(a.applicationId, b.applicationId);
  assert.deepEqual(await catalog.activeKeys(), []);
  await assert.rejects(catalog.reserve('site-a'), /ALREADY_RESERVED/);
  await assert.rejects(catalog.reserve('SITE-A'), /KEY_INVALID/);
  await assert.rejects(catalog.reserve('nul'), /KEY_INVALID/);
  for (const site of [a, b]) {
    const folder = path.join(apps, site.applicationKey);
    await mkdir(folder);
    await writeFile(path.join(folder, 'app.manifest.json'), JSON.stringify({ appId: site.applicationId }));
  }
  await assert.rejects(catalog.activate(a, async () => false), /ONBOARDING_INCOMPLETE/);
  assert.equal((await catalog.find(a.applicationKey))?.phase, 'pending');
  const restartedPending = await LocalV1SiteCatalog.open(runtime, apps, false);
  assert.equal((await restartedPending.find(a.applicationKey))?.applicationId, a.applicationId);
  await restartedPending.activate(a, async () => true);
  await restartedPending.activate(b, async () => true);
  const saved = JSON.parse(await readFile(file, 'utf8'));
  assert.match(saved.customerId, /^[0-9a-f-]{36}$/);
  assert.notEqual(saved.customerId, a.applicationId);
  assert.notEqual(saved.customerId, b.applicationId);
  assert.equal(saved.revision, 4);

  const restarted = await LocalV1SiteCatalog.open(runtime, apps, false);
  assert.deepEqual(await restarted.activeKeys(), ['site-a', 'site-b']);
  assert.equal((await restarted.find('site-a'))?.applicationId, a.applicationId);
  assert.equal((await restarted.find('site-b'))?.applicationId, b.applicationId);
  const snapshot = await readFile(file);
  const wrong = path.join(apps, 'site-b', 'app.manifest.json');
  await writeFile(wrong, JSON.stringify({ appId: a.applicationId }));
  await assert.rejects(restarted.manifestOwner(b), /OWNER_CHANGED/);
  await assert.rejects(LocalV1SiteCatalog.open(runtime, apps, false), /OWNER_CHANGED/);
  assert.deepEqual(await readFile(file), snapshot);
  await writeFile(wrong, JSON.stringify({ appId: b.applicationId }));
  await mkdir(path.join(apps, 'foreign'));
  await writeFile(path.join(apps, 'foreign', 'app.manifest.json'), JSON.stringify({ appId: randomUUID() }));
  await assert.rejects(LocalV1SiteCatalog.open(runtime, apps, false), /UNREGISTERED_APPLICATION_PATH/);
  await assert.rejects(LocalV1SiteCatalog.open(runtime, apps, true), /REQUIRES_EMPTY_ROOTS/);
  assert.deepEqual(await readFile(file), snapshot);
  console.log(JSON.stringify({ customerId: saved.customerId, a: a.applicationId, b: b.applicationId, catalog: file }));
});

test('serializes concurrent reservations and admissions', async () => {
  const parent = await realpath(process.env.LOCAL_V1_CATALOG_TEST_ROOT ?? '.');
  const root = await mkdtemp(path.join(parent, 'c2-catalog-concurrent-'));
  const apps = path.join(root, 'apps');
  const runtime = path.join(root, 'runtime');
  await mkdir(apps);
  await mkdir(runtime);
  const catalog = await LocalV1SiteCatalog.open(runtime, apps, true);
  const attempts = await Promise.allSettled([catalog.reserve('one'), catalog.reserve('one'), catalog.reserve('two')]);
  assert.deepEqual(attempts.map(result => result.status), ['fulfilled', 'rejected', 'fulfilled']);
  assert.notEqual((await catalog.find('one'))?.applicationId, (await catalog.find('two'))?.applicationId);
  assert.deepEqual(await catalog.activeKeys(), []);
});

test('clears only a failed, unpublished reservation', async () => {
  const parent = await realpath(process.env.LOCAL_V1_CATALOG_TEST_ROOT ?? '.');
  const root = await mkdtemp(path.join(parent, 'c2-catalog-recovery-'));
  const apps = path.join(root, 'apps');
  const runtime = path.join(root, 'runtime');
  await mkdir(apps);
  await mkdir(runtime);
  const catalog = await LocalV1SiteCatalog.open(runtime, apps, true);
  const first = await catalog.reserve('site-a');
  await catalog.discardUnpublished(first);
  const second = await catalog.reserve('site-a');
  assert.notEqual(second.applicationId, first.applicationId);
  await assert.rejects(catalog.discardUnpublished(first), /SITE_INTENT_CHANGED/);
  await mkdir(path.join(apps, 'site-a'));
  await assert.rejects(catalog.discardUnpublished(second), /SITE_PATH_IN_USE/);
  assert.deepEqual(await catalog.find('site-a'), second);
});

test('keeps the same Page route and different saved source in separate synthetic site roots', async () => {
  const parent = await realpath(process.env.LOCAL_V1_CATALOG_TEST_ROOT ?? '.');
  const root = await mkdtemp(path.join(parent, 'c2-page-storage-'));
  const apps = path.join(root, 'apps');
  const runtime = path.join(root, 'runtime');
  await mkdir(apps);
  await mkdir(runtime);
  const catalog = await LocalV1SiteCatalog.open(runtime, apps, true);
  const sites = await Promise.all(['fixture-north', 'fixture-south'].map(key => catalog.reserve(key)));
  const pages = await Promise.all(sites.map(async site => {
    const folder = path.join(apps, site.applicationKey);
    const directory = path.join(folder, 'src', 'pages');
    await mkdir(directory, { recursive: true });
    await writeFile(path.join(folder, 'app.manifest.json'), JSON.stringify({ appId: site.applicationId }));
    const service = new VisualArtifactService(directory, 'page');
    return { site, directory, service, initial: await service.create('home', '/home') };
  }));
  assert.notEqual(pages[0].initial.metadata?.artifactId, pages[1].initial.metadata?.artifactId);

  for (const [index, page] of pages.entries()) {
    const other = pages[1 - index]!;
    const unchanged = await other.service.read(other.initial.locator);
    const saved = await page.service.saveCandidate(page.initial.locator, {
      ...page.initial.files,
      source: page.initial.files.source.replace('</section>', page.site.applicationKey + '</section>'),
    }, page.initial.hash, {
      validate: candidate => validateVisualRoleSyntax(candidate.files).then(() => undefined),
      admit: async () => { await catalog.manifestOwner(page.site); },
    });
    assert.notEqual(saved.hash, page.initial.hash);
    assert.deepEqual(await other.service.read(other.initial.locator), unchanged);
    const reopened = new VisualArtifactService(page.directory, 'page');
    const stored = await reopened.read(page.initial.locator);
    assert.equal(stored.hash, saved.hash);
    assert.ok(stored.files.source.includes(page.site.applicationKey));
  }
  console.log(JSON.stringify({ pageFixtureRoot: root, siteIds: sites.map(site => site.applicationId) }));
});
