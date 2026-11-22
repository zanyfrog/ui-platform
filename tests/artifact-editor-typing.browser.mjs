import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { build } from 'esbuild';

test('artifact editor keeps the same typing controls through draft updates and autosave', async t => {
  const { chromium } = createRequire(new URL('../../ui-base/package.json', import.meta.url))('playwright');
  const bundle = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `
        import '@ui-base/ui';
        import '@ui-base/forms/textbox';
        import { mountEditorShell } from './src/client/artifact-editor/shell.ts';
        import { invalidateEditorSession } from './src/client/artifact-editor/session.ts';
        import { EditorRuntimeContext } from './src/client/artifact-editor/context.ts';
        import { configureAutosave } from './src/client/artifact-editor/autosave-configuration.ts';

        const manifest = { artifactId: 'fixture', artifactType: 'dataset', definitionVersion: 1, name: 'Scout' };
        const schema = { dataset: { id: 'scout', key: 'scout', name: 'Scout', pluralName: 'Scouts' },
          fields: [{ id: 'f1', key: 'firstName', type: 'string' }] };
        const file = { path: 'dataset.json', role: 'definition', content: JSON.stringify(schema, null, 2) };
        const diagnostic = { severity: 'warning', code: 'fixture.diagnostic', message: 'Fixture diagnostic',
          file: 'dataset.json', line: 2, column: 3 };
        const artifact = { locator: 'datasets/scout', manifest, manifestContent: JSON.stringify(manifest),
          checksum: 'dataset-0', capabilities: { edit: true, format: true },
          validation: { valid: true, diagnostics: [diagnostic] }, references: { outgoing: [] },
          files: [file, { path: 'notes.txt', role: 'notes', content: Array.from({ length: 140 }, (_, i) => 'line ' + i).join('\\n') }],
          presentation: {
            id: 'fixture', artifactType: 'dataset', definitionVersion: 1,
            sections: [{ id: 'general', label: 'General', target: 'manifest',
              fields: [{ id: 'name', label: 'Display name', control: 'text', path: ['name'] }] }],
          } };
        const dataset = artifact.locator;
        const route = 'routes/fixture';
        const routeManifest = { ...manifest, artifactId: 'route-fixture', artifactType: 'route', config: { path: '/start', page: 'home' } };
        const disk = new Map([[dataset, artifact], [route, { ...artifact, locator: route, manifest: routeManifest,
          manifestContent: JSON.stringify(routeManifest), checksum: 'route-0', files: [], validation: { valid: true, diagnostics: [] }, presentation: undefined }]]);
        let notifyExternal, pendingSave;
        const requests = [];
        const fixture = { hold: false, requests };
        const transport = {
          async load(locator) { return structuredClone(disk.get(locator)); },
          async save(locator, changes) {
            requests.push({ locator, changes: structuredClone(changes) });
            const result = fixture.hold ? await new Promise(resolve => { pendingSave = resolve; }) : 'unchanged';
            const current = disk.get(locator);
            if (changes.expectedChecksum !== current.checksum || result === 'conflict')
              throw Object.assign(new Error('Fixture save conflict'), { status: 409 });
            const saved = structuredClone(current);
            for (const [path, content] of Object.entries(changes.files)) {
              saved.files.find(item => item.path === path).content =
                result === 'format' && path === 'dataset.json' ? JSON.stringify(JSON.parse(content), null, 2) + '\\n' : content;
            }
            if (changes.manifest !== undefined) {
              saved.manifestContent = changes.manifest;
              saved.manifest = JSON.parse(changes.manifest);
            }
            saved.checksum = locator + '-' + requests.length;
            disk.set(locator, saved);
            return { saved: true, artifact: structuredClone(saved), validation: saved.validation };
          },
          subscribe(locator, listener) { notifyExternal = listener; return () => { notifyExternal = undefined; }; },
        };
        const context = new EditorRuntimeContext('fixture', () => transport);
        configureAutosave({ enabled: true, delayMs: 500 });
        window.fetch = async url => new Response(JSON.stringify(url === '/api/editor/session'
          ? { revision: '1', csrfToken: 'fixture', fixtures: [], principal: { subjectId: 'fixture' } }
          : { fieldTypes: ['string', 'id'] }));
        context.open(dataset).then(() => {
          window.fixture = Object.assign(fixture, {
            snapshot: () => context.snapshot,
            waiting: () => !!pendingSave,
            finishSave(result) { const complete = pendingSave; pendingSave = undefined; complete(result); },
            refresh(content) {
              const saved = disk.get(dataset);
              saved.files[0].content = content;
              saved.checksum += '-external';
              notifyExternal({ appKey: 'fixture', locator: dataset, kind: 'changed', checksum: saved.checksum });
            },
            openRoute: async () => { await context.discard(); return context.open(route); },
            suspendEditor: invalidateEditorSession,
          });
          mountEditorShell(document.querySelector('main'), context);
        });
      `,
    },
    bundle: true,
    define: { 'import.meta.env.DEV': 'false' },
    write: false,
  });
  const browser = await chromium.launch({ executablePath: process.env.UI_BASE_CHROMIUM_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.setContent('<main></main><style>textarea { width: 500px; height: 150px; line-height: 18px; }</style>');
  const navigations = [];
  page.on('framenavigated', frame => { if (frame === page.mainFrame()) navigations.push(frame.url()); });
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await page.getByRole('tab', { name: 'Fields', exact: true }).click();
  const key = page.getByRole('textbox', { name: 'Field name', exact: true });
  await key.press('Home');
  const assertUnchangedControl = await key.evaluateHandle(e => e);
  await page.keyboard.type('new');
  assert.equal(await key.inputValue(), 'newfirstName');
  assert.equal(await assertUnchangedControl.evaluate(e => e.isConnected && document.activeElement === e && e.selectionStart === 3), true);

  await page.waitForFunction(() => window.fixture.snapshot().saveState === 'saved');
  assert.equal(await assertUnchangedControl.evaluate(e => document.activeElement === e && e.selectionStart === 3), true);
  await page.keyboard.type('X');
  assert.equal(await key.inputValue(), 'newXfirstName');

  await page.getByRole('tab', { name: 'Properties', exact: true }).click();
  const name = page.getByRole('textbox', { name: 'Display name' });
  await name.press('End');
  await page.keyboard.type(' test');
  assert.equal(await name.inputValue(), 'Scout test');
  assert.equal(await name.evaluate(e => document.activeElement === e), true);

  await page.getByRole('tab', { name: 'Source', exact: true }).click();
  const filePicker = page.getByLabel('Source file');
  await filePicker.press('ArrowDown');
  assert.equal(await filePicker.inputValue(), 'dataset.json');
  assert.equal(await filePicker.evaluate(e => document.activeElement === e), true);
  const source = page.getByRole('textbox', { name: 'Source for dataset.json' });
  await source.press('Control+Home');
  await page.keyboard.type('  ');
  assert.match(await source.inputValue(), /^  \{/);
  assert.equal(await source.evaluate(e => document.activeElement === e && e.selectionStart === 2), true);
  await page.keyboard.type('!');
  assert.equal(await page.getByText('Malformed JSON is preserved verbatim.', { exact: false }).isVisible(), true);

  await page.keyboard.press('Backspace');
  assert.equal(await page.getByText('Malformed JSON is preserved verbatim.', { exact: false }).isVisible(), false);
  await source.press('Delete');
  assert.equal(await page.getByText('Malformed JSON is preserved verbatim.', { exact: false }).isVisible(), true);
  await page.keyboard.type('{');

  await page.waitForFunction(() => window.fixture.snapshot().saveState === 'saved');
  const holdNextSave = () => page.evaluate(() => { window.fixture.hold = true; });
  const waitForSave = () => page.waitForFunction(() => window.fixture.waiting());
  const finishSave = result => page.evaluate(value => window.fixture.finishSave(value), result);
  const workingSource = () => page.evaluate(() => window.fixture.snapshot().artifact.files[0].content);
  const focusedSelection = input => input.evaluate(e => [document.activeElement === e, e.selectionStart, e.selectionEnd, e.selectionDirection]);
  await holdNextSave();
  await source.press('Control+Home');
  await page.keyboard.type(' ');
  await waitForSave();
  const older = await source.inputValue();
  await page.keyboard.type(' ');
  const newer = await source.inputValue();
  assert.equal(newer, ' ' + older);
  const retainedSource = await source.elementHandle();
  await finishSave('format');
  await waitForSave();
  assert.equal(await source.inputValue(), newer);
  assert.equal(await workingSource(), newer);
  assert.equal(await retainedSource.evaluate(e => document.activeElement === e && e.isConnected), true);
  assert.equal(await page.evaluate(() => window.fixture.requests.at(-1).changes.files['dataset.json']), newer);
  await source.evaluate(e => e.setSelectionRange(8, 13, 'backward'));
  await finishSave('format');
  await page.waitForFunction(() => window.fixture.snapshot().saveState === 'saved');
  const formatted = JSON.stringify(JSON.parse(newer), null, 2) + '\n';
  assert.equal(await source.inputValue(), formatted);
  assert.equal(await workingSource(), formatted);
  assert.deepEqual(await focusedSelection(source), [true, 8, 13, 'backward']);

  await source.evaluate(e => e.setSelectionRange(14, 14));
  await page.keyboard.type(' ');
  const subsequent = formatted.slice(0, 14) + ' ' + formatted.slice(14);
  assert.equal(await source.inputValue(), subsequent);
  await waitForSave();
  assert.equal(await page.evaluate(() => window.fixture.requests.at(-1).changes.files['dataset.json']), subsequent);
  const sameSource = await source.elementHandle();
  await source.evaluate(e => e.setSelectionRange(2, 6, 'forward'));
  await finishSave('unchanged');
  await page.waitForFunction(() => window.fixture.snapshot().saveState === 'saved');
  assert.equal(await sameSource.evaluate(e => e.isConnected), true);
  assert.deepEqual(await focusedSelection(source), [true, 2, 6, 'forward']);

  const refreshed = formatted.trimEnd() + '\n\n';
  await page.evaluate(content => window.fixture.refresh(content), refreshed);
  await page.waitForFunction(value => window.fixture.snapshot().artifact.files[0].content === value, refreshed);
  assert.equal(await source.inputValue(), refreshed);
  assert.deepEqual(await focusedSelection(source), [true, 2, 6, 'forward']);

  await source.press('Control+Home');
  await page.keyboard.type(' ');
  await page.keyboard.press('Backspace');
  assert.equal(await workingSource(), refreshed);
  const sourceTab = page.getByRole('tab', { name: 'Source', exact: true });
  const diagnosticsTab = page.getByRole('tab', { name: 'Saved diagnostics', exact: true });
  const retiringTab = await sourceTab.elementHandle();
  await sourceTab.press('ArrowRight');
  await page.waitForFunction(tab => !tab.isConnected, retiringTab);
  assert.equal(await diagnosticsTab.getAttribute('aria-selected'), 'true');
  assert.equal(await diagnosticsTab.evaluate(e => document.activeElement === e), true);
  await diagnosticsTab.press('ArrowLeft');
  assert.equal(await sourceTab.getAttribute('aria-selected'), 'true');
  assert.equal(await sourceTab.evaluate(e => document.activeElement === e), true);
  await diagnosticsTab.click();
  assert.equal(await diagnosticsTab.evaluate(e => document.activeElement === e), true);
  await page.getByRole('button', { name: 'Open dataset.json:2:3' }).click();
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Source for dataset.json');
  const diagnosticOffset = refreshed.indexOf('\n') + 3;
  assert.deepEqual((await focusedSelection(source)).slice(0, 3), [true, diagnosticOffset, diagnosticOffset]);
  await source.evaluate(e => e.setSelectionRange(8, 12, 'backward'));
  const laterRefresh = refreshed + '\n';
  await page.evaluate(content => window.fixture.refresh(content), laterRefresh);
  await page.waitForFunction(value => window.fixture.snapshot().artifact.files[0].content === value, laterRefresh);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.deepEqual(await focusedSelection(source), [true, 8, 12, 'backward']);

  await filePicker.press('ArrowDown');
  assert.equal(await filePicker.inputValue(), 'notes.txt');
  assert.equal(await filePicker.evaluate(e => document.activeElement === e), true);
  const notes = page.getByRole('textbox', { name: 'Source for notes.txt' });
  await notes.focus();
  const scroll = await notes.evaluate(e => {
    const offset = e.value.indexOf('line 70') + 4;
    e.setSelectionRange(offset, offset);
    e.scrollTop = 70 * parseFloat(getComputedStyle(e).lineHeight);
    return e.scrollTop;
  });
  assert.ok(scroll > 0);
  const notesContent = await notes.inputValue();
  await page.keyboard.type(' X');
  assert.equal(await notes.inputValue(), notesContent.replace('line 70', 'line X 70'));
  assert.equal(await notes.evaluate(e => document.activeElement === e && e.scrollTop), scroll);
  await waitForSave();
  await finishSave('conflict');
  await page.waitForFunction(() => window.fixture.snapshot().saveState === 'conflict');
  assert.equal(await notes.inputValue(), notesContent.replace('line 70', 'line X 70'));
  assert.equal(await notes.evaluate(e => document.activeElement === e && e.scrollTop), scroll);
  assert.equal(await page.getByRole('button', { name: 'Save now', exact: true }).isDisabled(), true);
  assert.equal(await page.evaluate(() => window.fixture.snapshot().artifact.files.find(file => file.path === 'notes.txt').content),
    notesContent.replace('line 70', 'line X 70'));
  await page.evaluate(() => { window.fixture.hold = false; return window.fixture.openRoute(); });
  await page.getByRole('tab', { name: 'Route designer', exact: true }).click();
  const route = page.getByRole('textbox', { name: 'Route path proof editor' });
  await route.press('End');
  await page.keyboard.type('/next');
  assert.equal(await route.inputValue(), '/start/next');
  assert.equal(await route.evaluate(e => document.activeElement === e), true);
  assert.equal(await page.getByText('Resolved local path: /start/next', { exact: true }).isVisible(), true);
  await route.press('Home');
  await route.press('Delete');
  assert.equal(await route.inputValue(), 'start/next');
  assert.equal(await page.getByText('Resolved local path: /start/next', { exact: true }).isVisible(), true);
  const routeControl = await route.elementHandle();
  await page.keyboard.type('go-');
  assert.equal(await route.inputValue(), 'go-start/next');
  assert.deepEqual((await focusedSelection(route)).slice(0, 3), [true, 3, 3]);
  assert.equal(await routeControl.evaluate(e => e.isConnected), true);
  assert.equal(await page.getByText('Resolved local path: /go-start/next', { exact: true }).isVisible(), true);
  const pageReference = page.getByRole('textbox', { name: 'Page reference proof editor' });
  assert.equal(await pageReference.inputValue(), 'home');
  await pageReference.press('End');
  await page.keyboard.type('-next');
  assert.equal(await pageReference.inputValue(), 'home-next');
  assert.deepEqual(await page.evaluate(() => window.fixture.snapshot().artifact.manifest.config),
    { path: 'go-start/next', page: 'home-next' });
  assert.equal(await page.evaluate(() => window.fixture.snapshot().artifact.manifest.artifactId), 'route-fixture');
  await page.evaluate(() => window.fixture.suspendEditor());
  assert.equal(await route.count(), 0);
  assert.equal(await page.getByRole('heading', { name: 'Editor access suspended' }).isVisible(), true);
  assert.equal(await page.locator('.artifact-source-editor').count(), 0);
  assert.deepEqual(navigations, []);
  assert.deepEqual(pageErrors, []);
});
