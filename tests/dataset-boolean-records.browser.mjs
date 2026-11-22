import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

test('Records uses keyboard-accessible Boolean choices and sends typed values', async t => {
  const { chromium } = createRequire(new URL('../../ui-base/package.json', import.meta.url))('playwright');
  const bundle = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `
        import { renderDatasetRecords } from './src/client/artifact-editor/dataset-editor.ts';
        import { invalidateEditorSession } from './src/client/artifact-editor/session.ts';
        const schema = { dataset: { id: 'scout' }, fields: [
          { id: 'field-id', key: 'id', type: 'id', required: true },
          { id: 'field-active', key: 'active', type: 'boolean', required: true },
          { id: 'field-default', key: 'defaulted', type: 'boolean', required: true, default: false },
          { id: 'field-consent', key: 'consent', type: 'boolean' },
          { id: 'field-restricted', key: 'restricted', type: 'boolean' },
          { id: 'field-note', key: 'note', type: 'string' },
        ] };
        const rows = [{ id: 'existing', active: true, defaulted: false, consent: true, restricted: true, note: 'keep' },
          { id: 'conditional', active: false, defaulted: false, note: 'leave alone' }];
        const publication = { version: 1, checksum: 'sha256:fixture' };
        window.writes = [];
        window.eligibility = [];
        window.fixture = { rows, publication, inspect: 0, listed: 0 };
        window.fetch = async (url, options) => {
          const config = window.fixture;
          if (url === '/api/editor/session') return Response.json({ revision: config.revision ?? '1', csrfToken: 'test', principal: { subjectId: 'test' } });
          if (url.includes('/datasets/status')) return Response.json({ appliedSchema: schema, publication });
          const intent = JSON.parse(options.body);
          if (url.endsWith('/record-eligibility')) {
            window.eligibility.push(intent);
            config.inspect++;
            const row = rows.find(item => item.id === intent.recordId);
            const fields = schema.fields.filter(field => field.key !== 'restricted' && intent.fieldIds.includes(field.id))
              .map(field => {
                const write = field.key === 'note' || (config.revoked && field.key === 'consent') ||
                  (config.denyRequired && intent.operation === 'create' && field.key === 'active') ? 'denied'
                  : row?.id === 'conditional' && field.key === 'consent' ? 'conditional' : 'eligible';
                const access = { fieldId: field.id, write };
                return !row ? access : row[field.key] == null ? { ...access, state: 'unset' }
                  : { ...access, state: 'value', value: row[field.key] };
              });
            if (config.eligibilityFail) return Response.json({}, { status: 503 });
            return Response.json({ version: 1, datasetId: intent.datasetId, operation: intent.operation,
              recordId: config.wrongRecord ? 'wrong' : intent.recordId, publication, fields,
              expiresAt: new Date(Date.now() + (config.ttl ?? 15000)).toISOString() });
          }
          if (url.endsWith('/operations')) {
            window.writes.push(intent);
            if (config.uncertain) throw new Error('Disconnected');
            const [row] = intent.records;
            if (intent.operation === 'insert') rows.push({ defaulted: false, ...row });
            if (intent.operation === 'update') Object.assign(rows.find(value => value.id === row.id), row);
            return Response.json({ success: true });
          }
          config.listed++;
          if (config.pause) {
            await new Promise(resolve => { window.releaseListing = resolve; });
            config.pause = false;
          }
          if (config.readFail) return Response.json({}, { status: 403 });
          return Response.json(config.incomplete ? [{}] : rows.map(({ id }) => ({ id })));
        };
        const container = document.querySelector('main');
        const context = { applicationKey: 'fixture', pending: false, snapshot: { artifact: { locator: 'datasets/scout' } },
          async perform(action) { this.pending = true; render(); try { await action(); } finally { this.pending = false; render(); } } };
        function render() { container.replaceChildren(); renderDatasetRecords(container, context, {}); }
        render();
        window.changeSession = () => { window.fixture.revision = '2'; invalidateEditorSession(); render(); };
      `,
    },
    alias: { '@uib/platform-core/application-data': fileURLToPath(new URL('../packages/platform-core/src/application-data.ts', import.meta.url)) },
    bundle: true,
    write: false,
  });
  const browser = await chromium.launch({ executablePath: process.env.UI_BASE_CHROMIUM_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.route('http://localhost/', route => route.fulfill({ contentType: 'text/html', body: '<main></main>' }));
  await page.goto('http://localhost/');
  const uiStyles = createRequire(import.meta.url).resolve('@ui-base/ui/styles.css');
  await page.addStyleTag({ content: await readFile(uiStyles, 'utf8') });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await page.getByRole('button', { name: 'Load applied Dataset status' }).click();
  const newRecord = page.locator('form').filter({ has: page.getByRole('button', { name: 'Create record' }) });
  const initial = newRecord.getByRole('group', { name: 'active (required)' });
  const consent = newRecord.locator('uib-toggle[label="consent"]');
  const byRecord = id => page.locator('form').filter({ hasText: 'id — ' + id + ' (read only)' });
  const create = page.getByRole('button', { name: 'Create record' });
  const reload = page.getByRole('button', { name: 'Reload records' });
  const writes = () => page.evaluate(() => window.writes);
  const eligibilityCalls = () => page.evaluate(() => window.fixture.inspect);
  await initial.waitFor();
  assert.equal(await initial.getByRole('radio').count(), 2);
  assert.equal(await initial.getByRole('radio', { checked: true }).count(), 0);
  assert.equal(await create.isDisabled(), true);
  assert.equal(await newRecord.locator('uib-toggle[label="defaulted"]').getByRole('radio', { name: 'No' }).isChecked(), true);
  assert.equal(await consent.getByRole('radio').count(), 3);
  assert.equal(await consent.getByRole('radio', { name: 'Not applicable' }).isChecked(), true);
  assert.equal(await consent.getByRole('radio', { name: 'Not applicable' }).textContent(), 'Not set');
  assert.equal(await newRecord.getByRole('textbox', { name: 'New note' }).count(), 0);
  assert.equal(await page.getByText(/restricted/).count(), 0);
  assert.equal(await byRecord('conditional').getByText('consent — Not set (read only)').count(), 1);
  assert.equal(await byRecord('conditional').locator('uib-toggle[label="consent"]').count(), 0);
  const firstInspect = await page.evaluate(() => window.eligibility[0].fieldIds);
  assert.ok(firstInspect.includes('field-active'));

  const yes = initial.getByRole('radio', { name: 'Yes', exact: true });
  const no = initial.getByRole('radio', { name: 'No', exact: true });
  await yes.focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await no.isChecked(), true);
  assert.equal(await no.evaluate(node => node === document.activeElement), true);
  assert.equal(await create.isEnabled(), true);
  const listCalls = await page.evaluate(() => window.fixture.listed);
  await reload.click();
  assert.equal(await page.getByText('Save or discard your changes before reloading.').count(), 1);
  assert.equal(await page.evaluate(() => window.fixture.listed), listCalls);
  assert.equal((await writes()).length, 0);
  assert.equal(await no.isChecked(), true);
  await create.click();
  await page.waitForFunction(() => window.writes.length === 1 && document.querySelectorAll('form').length === 4);
  const [insert] = await writes();
  assert.deepEqual(insert.records, [{ id: insert.records[0].id, active: false }]);
  const added = byRecord(insert.records[0].id);
  const unset = added.locator('uib-toggle[label="consent"]');
  assert.equal(await unset.getByRole('radio', { name: 'Not applicable' }).isChecked(), true);
  assert.equal(await added.locator('uib-toggle[label="active"]').getByRole('radio', { name: 'No' }).isChecked(), true);
  const activeToggle = added.locator('uib-toggle[label="active"]');
  const selectedNo = activeToggle.getByRole('radio', { name: 'No' });
  const toggleYes = activeToggle.getByRole('radio', { name: 'Yes' });
  assert.notEqual(await selectedNo.evaluate(node => getComputedStyle(node).backgroundColor),
    await toggleYes.evaluate(node => getComputedStyle(node).backgroundColor));
  await selectedNo.focus();
  await page.keyboard.press('ArrowLeft');
  assert.equal(await toggleYes.isChecked(), true);
  assert.equal(await toggleYes.evaluate(node => node === node.getRootNode().activeElement), true);
  await added.getByRole('button', { name: 'Update record' }).click();
  await page.waitForFunction(() => window.writes.length === 2 && document.querySelectorAll('form').length === 4);
  assert.deepEqual((await writes())[1].records, [{ id: insert.records[0].id, active: true }]);

  const existing = byRecord('existing');
  await existing.getByRole('radio', { name: 'Not applicable' }).click();
  await existing.getByRole('button', { name: 'Update record' }).click();
  await page.waitForFunction(() => window.writes.length === 3 && document.querySelectorAll('form').length === 4);
  assert.deepEqual((await writes())[2].records, [{ id: 'existing', consent: null }]);
  assert.equal(await existing.getByRole('radio', { name: 'Not applicable' }).isChecked(), true);
  assert.deepEqual(await page.evaluate(() => window.fixture.rows[0]), {
    id: 'existing', active: true, defaulted: false, consent: null, restricted: true, note: 'keep',
  });

  await existing.locator('uib-toggle[label="consent"]').getByRole('radio', { name: 'Yes' }).click();
  await reload.click();
  await page.getByRole('button', { name: 'Discard changes and reload' }).click();
  await existing.getByRole('radio', { name: 'Not applicable' }).waitFor();
  assert.equal(await existing.getByRole('radio', { name: 'Not applicable' }).isChecked(), true);
  assert.equal((await writes()).length, 3);

  await page.evaluate(() => { window.fixture.ttl = 1200; });
  await reload.click();
  await existing.locator('uib-toggle[label="consent"]').getByRole('radio', { name: 'No', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('uib-toggle[label="consent"]')?.hasAttribute('disabled'));
  await existing.locator('uib-toggle[label="consent"][disabled]').waitFor();
  const beforeSave = await eligibilityCalls();
  await page.evaluate(() => { window.fixture.ttl = 15000; });
  await existing.getByRole('button', { name: 'Update record' }).click();
  await page.waitForFunction(() => window.writes.length === 4 && document.querySelectorAll('form').length === 4);
  assert.ok(await eligibilityCalls() > beforeSave);
  assert.deepEqual((await writes())[3].records, [{ id: 'existing', consent: false }]);

  for (const failure of ['readFail', 'incomplete', 'eligibilityFail', 'wrongRecord']) {
    await page.evaluate(flag => { window.fixture[flag] = true; }, failure);
    await reload.click();
    await page.getByText('Records are unavailable. Reload to check current access.').waitFor();
    assert.equal(await page.locator('form').count(), 0);
    await page.evaluate(flag => { window.fixture[flag] = false; }, failure);
    await reload.click();
    await existing.waitFor();
  }

  for (const cause of ['policy', 'publication', 'record']) {
    await existing.locator('uib-toggle[label="consent"]').getByRole('radio', { name: 'Yes' }).click();
    await page.evaluate(value => {
      if (value === 'policy') window.fixture.revoked = true;
      if (value === 'publication') window.fixture.publication.version++;
      if (value === 'record') window.fixture.rows[0].note = 'concurrent';
    }, cause);
    await existing.getByRole('button', { name: 'Update record' }).click();
    await page.getByText(/could not be verified or saved/).waitFor();
    assert.equal((await writes()).length, 4);
    assert.equal(await page.locator('form').count(), 0);
    await page.evaluate(() => { window.fixture.revoked = false; });
    await page.getByRole('button', { name: 'Discard changes and reload' }).click();
    await existing.waitFor();
  }

  await page.evaluate(() => { window.fixture.denyRequired = true; });
  await reload.click();
  await page.getByText(/cannot currently be created/).waitFor();
  assert.equal(await create.isDisabled(), true);
  await page.evaluate(() => { window.fixture.denyRequired = false; });
  await reload.click();
  await existing.waitFor();

  await page.evaluate(() => { window.fixture.uncertain = true; });
  await existing.locator('uib-toggle[label="consent"]').getByRole('radio', { name: 'Yes' }).click();
  await existing.getByRole('button', { name: 'Update record' }).click();
  await page.getByText(/could not be verified or saved/).waitFor();
  assert.equal((await writes()).length, 5);
  assert.equal(await page.locator('form').count(), 0);
  await page.evaluate(() => { window.fixture.uncertain = false; });
  await page.getByRole('button', { name: 'Discard changes and reload' }).click();
  await existing.waitFor();
  assert.equal((await writes()).length, 5);

  await page.evaluate(() => { window.fixture.pause = true; });
  await reload.click();
  await page.waitForFunction(() => !!window.releaseListing);
  await page.evaluate(() => { window.changeSession(); window.releaseListing(); });
  await page.waitForFunction(() => !document.querySelector('button[disabled]'));
  assert.equal(await page.locator('form').count(), 0);
  assert.equal((await writes()).length, 5);
});
