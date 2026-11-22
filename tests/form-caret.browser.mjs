import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { build } from 'esbuild';

test('a Dataset Form textbox keeps the caret while typing into an existing value', async t => {
  const { chromium } = createRequire(new URL('../../ui-base/package.json', import.meta.url))('playwright');
  const bundle = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `
        import { UibFormsTextbox } from '@ui-base/forms/textbox';
        import { attachFormRuntime } from './packages/visual-artifacts/src/form-runtime.ts';

        // The pilot's textbox exposes selection only on the native input.
        customElements.define('pilot-textbox', class extends UibFormsTextbox {
          get selectionStart() { return undefined; }
          get selectionEnd() { return undefined; }
        });
        const root = document.querySelector('main').attachShadow({ mode: 'open' });
        const inputs = { operation: 'edit', initialRecord: { id: 'patrol', name: 'Eagle Patrol' } };
        const metadata = { form: { node: 'form',
          fields: [{ id: 'name', node: 'name', key: 'name', label: 'name', type: 'string' }],
        } };
        const state = {};
        const runtime = attachFormRuntime(metadata, root, state, {}, () => inputs, render, () => {});
        function render() {
          const restore = runtime.captureFocus();
          root.innerHTML = '<div data-uip-node="form"><pilot-textbox data-uip-node="name"></pilot-textbox></div>';
          runtime.paint();
          restore?.();
        }
        window.repaintWithValue = value => { state.values.name = value; render(); };
        render();
      `,
    },
    bundle: true,
    write: false,
  });
  const browser = await chromium.launch({ executablePath: process.env.UI_BASE_CHROMIUM_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  await page.setContent('<main></main>');
  await page.addScriptTag({ content: bundle.outputFiles[0].text });

  const textbox = page.getByRole('textbox', { name: 'name', exact: true });
  await textbox.press('End');
  await page.keyboard.type(' A');
  assert.equal(await textbox.inputValue(), 'Eagle Patrol A');
  assert.equal(await textbox.evaluate(input => input.selectionStart), 14);

  await textbox.press('Home');
  await textbox.press('ArrowRight');
  await page.keyboard.type('XY');
  assert.equal(await textbox.inputValue(), 'EXYagle Patrol A');
  assert.equal(await textbox.evaluate(input => input.selectionStart), 3);
  await textbox.evaluate(input => input.setSelectionRange(0, 10, 'backward'));
  await page.evaluate(() => window.repaintWithValue('AB'));
  assert.equal(await textbox.inputValue(), 'AB');
  assert.deepEqual(await textbox.evaluate(input => [input.getRootNode().activeElement === input,
    input.selectionStart, input.selectionEnd, input.selectionDirection]), [true, 0, 2, 'backward']);
});

test('the visual renderer restores selection after form repaints and leaves unavailable controls unfocused', async t => {
  const { chromium } = createRequire(new URL('../../ui-base/package.json', import.meta.url))('playwright');
  const bundle = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `
        import { mountVisualArtifact } from './packages/visual-artifacts/src/runtime.ts';
        import { generateForm } from './packages/visual-artifacts/src/form.ts';

        const metadata = { schemaVersion: 1, artifactId: 'art_caret', componentId: 'cmp_platform_caret',
          kind: 'component', name: 'caret', displayName: 'Caret' };
        const files = generateForm(metadata, { dataset: { id: 'fixture', key: 'records', name: 'Records' }, fields: [
          { id: 'id', key: 'id', type: 'id' },
          { id: 'name', key: 'name', type: 'string', required: true },
          { id: 'copy', key: 'copy', type: 'string' },
          { id: 'notes', key: 'notes', type: 'string' },
          { id: 'patrol', key: 'patrol', type: 'string' },
        ] });
        metadata.form.fields.find(field => field.key === 'copy').calculation = {
          persist: false, expression: { version: 1, expression: { kind: 'field', fieldId: 'name' } },
        };
        metadata.form.fields.find(field => field.key === 'patrol').lookup = { datasetId: 'patrols', labelField: 'name' };
        metadata.public.properties.showName = { type: 'boolean', default: true };
        metadata.public.properties.notesType = { type: 'string', default: 'text' };
        metadata.bindings = [{ node: 'control_notes', target: 'attribute:type', value: 'public.notesType' }];
        metadata.conditions = [{ node: 'row_name', when: 'public.showName' }];
        metadata.modes.overrides.hidden = { control_name: { visible: false } };
        const source = files.source.replace(
          '<uib-forms-textbox data-uip-node="control_notes" name="notes" label="notes"></uib-forms-textbox>',
          '<input type="text" data-uip-node="control_notes" aria-label="notes">')
          .replace('<uib-forms-textbox data-uip-node="control_patrol" name="patrol" label="patrol"></uib-forms-textbox>',
            '<uib-forms-select data-uip-node="control_patrol" name="patrol" label="patrol"></uib-forms-select>');
        let inputs = { operation: 'edit', initialRecord: { id: 'fixture', name: 'Eagle Patrol', notes: 'Field Notes', patrol: '' } };
        let resolveLookup;
        let lookups = 0, writes = 0, renders = 0, inputEvents = 0, changeEvents = 0, updates = 0;
        const fieldAuthorization = { fixture: { name: {} } };
        const runtime = mountVisualArtifact({ metadata, source, css: files.css }, {
          inputs, components: [], packages: [],
          fieldAuthorization,
          services: {
            'dataset.read': () => { lookups++; return new Promise(resolve => { resolveLookup = resolve; }); },
            'dataset.write': () => { writes++; throw new Error('Invalid fixture should not write'); },
          },
        });
        document.querySelector('main').append(runtime.host);
        const replaceChildren = runtime.root.replaceChildren.bind(runtime.root);
        runtime.root.replaceChildren = (...nodes) => { renders++; replaceChildren(...nodes); };
        const count = event => {
          const owner = event.composedPath().find(node => node.dataset?.uipNode)?.dataset.uipNode;
          if (!['control_name', 'control_notes'].includes(owner)) return;
          if (event.type === 'input') inputEvents++;
          else changeEvents++;
        };
        runtime.root.addEventListener('input', count, true);
        runtime.root.addEventListener('change', count, true);
        runtime.state.values = new Proxy(runtime.state.values, {
          set(target, key, value) {
            if (['name', 'notes'].includes(key) && target[key] !== value) updates++;
            return Reflect.set(target, key, value);
          },
        });
        window.fixture = {
          count: () => ({ renders, inputEvents, changeEvents, updates, lookups, writes }),
          update: patch => { inputs = { ...inputs, ...patch }; runtime.update(inputs); },
          denyName: () => { fieldAuthorization.fixture.name = { read: false, write: false }; runtime.update(inputs); },
          finishLookup: () => resolveLookup([{ id: 'eagle', name: 'Eagle Patrol' }]),
          waitForLookup: () => typeof resolveLookup === 'function',
          submit: () => runtime.root.querySelector('[data-uip-node="form"]').dispatchEvent(
            new CustomEvent('uib-forms-form-submit', { bubbles: true, detail: { valid: true } })),
          value: key => runtime.state.values[key],
          active: () => runtime.root.activeElement?.dataset.uipNode ?? null,
          destroy: () => {
            const control = runtime.root.querySelector('[data-uip-node="control_notes"]');
            runtime.destroy();
            control.value = 'late event';
            control.dispatchEvent(new Event('input', { bubbles: true }));
            runtime.update(inputs);
            return { connected: runtime.host.isConnected, notes: runtime.state.values.notes };
          },
        };
      `,
    },
    bundle: true,
    write: false,
  });
  const browser = await chromium.launch({ executablePath: process.env.UI_BASE_CHROMIUM_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  await page.setContent('<main></main>');
  const navigations = [], errors = [];
  page.on('framenavigated', frame => { if (frame === page.mainFrame()) navigations.push(frame.url()); });
  page.on('pageerror', error => errors.push(error.message));
  await page.addScriptTag({ content: bundle.outputFiles[0].text });

  const name = page.getByRole('textbox', { name: 'name', exact: true });
  const copy = page.getByRole('textbox', { name: 'copy', exact: true });
  const notes = page.getByRole('textbox', { name: 'notes', exact: true });
  const active = () => page.evaluate(() => window.fixture.active());
  const counts = () => page.evaluate(() => window.fixture.count());
  const update = patch => page.evaluate(value => window.fixture.update(value), patch);
  const selection = control => control.evaluate(e => [e.getRootNode().activeElement === e, e.selectionStart, e.selectionEnd, e.selectionDirection]);
  const checkPaint = async (control, start, end, direction, repaint) => {
    await control.focus();
    await control.evaluate((e, range) => e.setSelectionRange(...range), [start, end, direction]);
    const previous = await control.elementHandle();
    const before = await counts();
    await repaint();
    assert.equal(await previous.evaluate(e => e.isConnected), false);
    assert.deepEqual(await selection(control), [true, start, end, direction]);
    assert.deepEqual(await counts(), { ...before, renders: before.renders + 1 });
  };

  assert.equal(await name.inputValue(), 'Eagle Patrol');
  assert.equal(await notes.inputValue(), 'Field Notes');
  await page.waitForFunction(() => window.fixture.waitForLookup());
  const beforeTyping = await counts();
  await name.press('Home');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.type('XY');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Delete');
  await page.keyboard.press('End');
  await page.keyboard.type('!');
  assert.equal(await name.inputValue(), 'EXgle Patrol!');
  assert.equal(await copy.inputValue(), 'EXgle Patrol!');
  assert.equal(await active(), 'control_name');
  assert.equal(await name.evaluate(e => e.selectionStart), 'EXgle Patrol!'.length);
  const afterTyping = await counts();
  assert.equal(afterTyping.renders - beforeTyping.renders, 5);
  assert.equal(afterTyping.updates - beforeTyping.updates, 5);
  assert.ok(afterTyping.inputEvents - beforeTyping.inputEvents >= 5);

  await checkPaint(name, 1, 4, 'backward', () => update({}));
  await checkPaint(name, 2, 7, 'forward', async () => {
    await page.evaluate(() => window.fixture.finishLookup());
    await page.waitForFunction(() => document.querySelector('[data-uip-artifact]').shadowRoot
      .querySelector('[data-uip-node="control_patrol"]').getAttribute('option-items').includes('Eagle Patrol'));
  });
  assert.equal(await counts().then(value => value.lookups), 1);

  const beforeNative = await counts();
  await notes.press('Home');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.type('++');
  assert.equal(await notes.inputValue(), 'F++ield Notes');
  assert.equal(await notes.evaluate(e => e.selectionStart), 3);
  const afterNative = await counts();
  assert.equal(afterNative.renders - beforeNative.renders, 2);
  assert.equal(afterNative.updates - beforeNative.updates, 2);
  assert.equal(afterNative.inputEvents - beforeNative.inputEvents, 2);
  await checkPaint(notes, 2, 6, 'backward', () => update({}));
  await update({ notesType: 'number' });
  assert.equal(await page.getByRole('spinbutton', { name: 'notes' }).count(), 1);
  assert.equal(await active(), null);
  await update({ notesType: 'text' });
  assert.equal(await notes.inputValue(), 'F++ield Notes');

  await name.fill('');
  await page.evaluate(() => window.fixture.submit());
  const fieldError = page.locator('[data-uip-field-error="field_name"]');
  assert.match(await fieldError.textContent(), /name is required/);
  assert.equal(await counts().then(value => value.writes), 0);
  await name.press('Home');
  await page.keyboard.type('New');
  assert.equal(await fieldError.textContent(), '');
  assert.equal(await copy.inputValue(), 'New');
  await update({ mode: 'hidden' });
  assert.equal(await name.count(), 0);
  assert.equal(await active(), null);

  await update({ mode: 'public' });
  await name.focus();
  await update({ showName: false });
  assert.equal(await page.locator('[data-uip-node="control_name"]').count(), 0);
  assert.equal(await active(), null);

  await update({ showName: true });
  await name.focus();
  await update({ disabled: true });
  assert.equal(await name.isDisabled(), true);
  assert.equal(await active(), null);

  await update({ disabled: false });
  await name.focus();
  await update({ initialRecord: { id: 'other', name: 'Q', notes: 'Fresh', patrol: '' } });
  assert.equal(await name.inputValue(), 'Q');
  assert.equal(await active(), null);
  await name.focus();
  await page.evaluate(() => window.fixture.denyName());
  assert.equal(await name.count(), 0);
  assert.equal(await active(), null);

  await page.waitForFunction(() => window.fixture.count().lookups === 2);
  const beforeDestroy = await counts();
  assert.deepEqual(await page.evaluate(() => window.fixture.destroy()), { connected: false, notes: 'Fresh' });
  await page.evaluate(async () => {
    window.fixture.finishLookup();
    await new Promise(resolve => requestAnimationFrame(resolve));
  });
  assert.deepEqual(await counts(), { ...beforeDestroy, inputEvents: beforeDestroy.inputEvents + 1 });
  assert.deepEqual(navigations, []);
  assert.deepEqual(errors, []);
  t.diagnostic(JSON.stringify({ textboxTyping: {
    renders: afterTyping.renders - beforeTyping.renders, updates: afterTyping.updates - beforeTyping.updates,
    inputEvents: afterTyping.inputEvents - beforeTyping.inputEvents, changeEvents: afterTyping.changeEvents - beforeTyping.changeEvents,
  }, nativeTyping: { renders: afterNative.renders - beforeNative.renders, updates: afterNative.updates - beforeNative.updates,
    inputEvents: afterNative.inputEvents - beforeNative.inputEvents, changeEvents: afterNative.changeEvents - beforeNative.changeEvents },
  total: beforeDestroy }));
});
