// @vitest-environment happy-dom
import { expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { nativeUiBaseEntry } from '../src/server/native-ui-base.js';
import { projectAuthoringPage } from '../src/client/visual-artifacts/authoring-canvas.js';
import '@ui-base/ui/layout';

it('discovers and projects the admitted 0.5.3 layout contracts and declared slots', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'layout-catalog-'));
  try {
    const dest = path.join(root, 'node_modules', '@ui-base', 'ui');
    mkdirSync(dest, { recursive: true });
    execFileSync('tar', ['-xzf', path.resolve('vendor/native/ui-base-ui-0.5.3.tgz'), '-C', dest, '--strip-components=1']);
    const result = await nativeUiBaseEntry(root, { enabled: true, version: '^0.5.3', resolution: 'platform-only' });
    const definitions = JSON.parse(readFileSync(path.join(dest, 'ui.component.json'), 'utf8')).components;
    const names = ['stack', 'grid', 'row', 'column', 'splitter', 'accordion'];
    for (const name of names) expect(result!.components!.map(c => c.tagName)).toContain(`uib-${name}`);
    expect(result!.components!.map(c => c.tagName)).not.toContain('uib-tabs');
    const components = names.map(name => {
      const definition = definitions.find((d: any) => d.tagName === `uib-${name}`);
      return { id: definition.identity.componentId, tagName: definition.tagName, name: definition.identity.displayName, definition };
    });
    const source = '<uib-splitter data-uip-node="split" data-uip-component="@ui-base/ui:uib-splitter" position="2fr 1fr"><div data-uip-node="start" slot="start">Start</div><div data-uip-node="end" slot="end">End</div></uib-splitter>';
    const view = projectAuthoringPage(document, { key: 'layout', source, metadata: JSON.stringify({kind:'page', artifactId:'page', layout:{}}), artifactId:'page', partial:false, components });
    const projected = new DOMParser().parseFromString(view.html, 'text/html').querySelector('uib-splitter')!;
    expect(projected.getAttribute('position')).toBe('2fr 1fr');
    expect(projected.querySelector('[slot="start"]')?.textContent).toBe('Start');
    expect(projected.querySelector('[slot="end"]')?.textContent).toBe('End');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

it.each(['stack', 'grid', 'row', 'column', 'splitter', 'accordion'])(
  'loads the installed UI Base %s implementation', name => {
    const element = document.createElement(`uib-${name}`);
    document.body.append(element);
    expect(customElements.get(`uib-${name}`)).toBeDefined();
    expect(element.shadowRoot?.querySelector('slot')).toBeTruthy();
    element.remove();
  },
);

it('discovers the same admitted layout definitions from the installed package', async () => {
  const entry = await nativeUiBaseEntry(process.cwd(), { enabled: true, version: '^0.5.3', resolution: 'platform-only' });
  expect(entry?.version).toBe('0.5.4');
  expect(entry?.resolved).toBe(true);
  for (const name of ['stack', 'grid', 'row', 'column', 'splitter', 'accordion']) {
    expect(entry?.components?.some(component => component.tagName === `uib-${name}`)).toBe(true);
  }
});
