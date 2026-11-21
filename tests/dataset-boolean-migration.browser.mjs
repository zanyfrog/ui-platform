import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { build } from 'esbuild';

test('Development migration requires a Yes or No selection and separate fill approval', async t => {
  const { chromium } = createRequire(new URL('../../ui-base/package.json', import.meta.url))('playwright');
  const bundle = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: String.raw`
        import { renderDatasetDevelopment, renderDatasetFields } from './src/client/artifact-editor/dataset-editor.ts';
        const schema = { dataset: { id: 'fixture', name: 'Fixture', pluralName: 'Fixtures' },
          fields: [{ id: 'active-id', key: 'active', type: 'boolean', required: false }] };
        let status = { sourceChecksum: 'draft', sourceValid: true, validated: true, publication: { version: 1 },
          applied: true, diagnostic: 'DATASET_SOURCE_DIFFERS_FROM_APPLIED', connection: 'ready' };
        window.requests = [];
        window.confirm = () => true;
        window.fetch = async (url, init) => {
          if (url === '/api/editor/session') return Response.json({ revision: '1', csrfToken: 'csrf', principal: { subjectId: 'fixture' } });
          const body = init?.body ? JSON.parse(init.body) : undefined;
          window.requests.push({ url, body });
          if (url.includes('/capabilities?')) return Response.json({ fieldTypes: ['boolean'] });
          if (url.endsWith('/migration/preview')) return Response.json({ fieldId: 'active-id', fieldKey: 'active', defaultValue: false,
            fromVersion: 1, toVersion: 2, missingCount: 2, invalidCount: 0, previewToken: 'verified-preview' });
          if (url.endsWith('/migration/apply')) status = { ...status, publication: { version: 2 }, diagnostic: undefined, connection: 'disconnected' };
          if (url.endsWith('/connect')) status = { ...status, connection: 'ready' };
          return Response.json(status);
        };
        const context = { applicationKey: 'fixture', canEdit: true, pending: false, snapshot: { dirty: false, artifact: {
          checksum: 'draft', locator: 'datasets/fixture', files: [{ path: 'dataset.json', role: 'definition', content: JSON.stringify(schema) }],
        } }, async perform(action) { await action(); render(); },
          setFile(_path, content) {
            this.snapshot.artifact.files[0].content = content;
            window.savedSchema = JSON.parse(content);
          },
        };
        renderDatasetFields(document.querySelector('aside'), context, { onCleanup() {} });
        function render() { renderDatasetDevelopment(document.querySelector('main'), context, {}); }
        render();
      `,
    },
    bundle: true,
    write: false,
  });
  const browser = await chromium.launch({ executablePath: process.env.UI_BASE_CHROMIUM_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.route('http://localhost/', route => route.fulfill({ contentType: 'text/html', body: '<aside></aside><main></main>' }));
  await page.goto('http://localhost/');
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await page.getByRole('checkbox', { name: 'Required' }).check();
  const savedDefault = page.getByLabel('Default value', { exact: true });
  assert.equal(await savedDefault.inputValue(), '');
  await savedDefault.selectOption('false');
  assert.deepEqual(await page.evaluate(() => window.savedSchema.fields[0]), {
    id: 'active-id', key: 'active', type: 'boolean', required: true, default: false,
  });
  await page.getByRole('button', { name: 'Validate saved definition' }).click();
  const select = page.getByLabel('Confirm saved default');
  await select.waitFor();
  assert.equal(await select.inputValue(), '');
  const preview = page.getByRole('button', { name: 'Preview migration' });
  assert.equal(await preview.isDisabled(), true);
  await select.selectOption('false');
  await preview.click();
  await page.getByText('2 missing', { exact: false }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Apply with clean records' }).isDisabled(), true);
  const fill = page.getByRole('button', { name: 'Apply and fill missing values' });
  assert.equal(await fill.isDisabled(), true);
  await page.getByRole('checkbox', { name: 'Fill missing values with No' }).check();
  await fill.click();
  await page.getByText('Version 2 applied.', { exact: false }).waitFor();
  const requests = await page.evaluate(() => window.requests);
  assert.deepEqual(requests.at(-1).body, {
    locator: 'datasets/fixture', expectedChecksum: 'draft', mode: 'fill-missing', fillApproved: true,
    confirmed: true, selectedDefault: false, previewToken: 'verified-preview',
  });
  await page.getByRole('button', { name: /^Connect Runtime/ }).click();
  await page.getByText('Runtime: ready', { exact: false }).waitFor();
});
