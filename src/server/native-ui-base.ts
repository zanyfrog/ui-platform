import { lstat, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { isVersionCompatible } from '@uib/platform-core';
import type { AppPackageDeclaration, AppPackageListEntry, ComponentManifestEntry } from '../shared/types.js';

export const nativeUiBaseName = '@ui-base/ui';
/** Typed refusal lets discovery distinguish an installation failure from I-AM denial. */
export class NativeUiBasePathError extends Error {
  constructor() { super('Native UI Base inputs must use physical installed paths.'); this.name = 'NativeUiBasePathError'; }
}
const admitted = [
  { tag: 'uib-card', id: 'cmp_platform_5d42b928-83bf-4b18-a4c0-48b06c2efa1', module: './src/layout/uib-card.js' },
  { tag: 'uib-panel', id: '@ui-base/ui:uib-panel', module: './src/layout/uib-panel.js' },
  { tag: 'uib-action-button', id: '@ui-base/ui:uib-action-button', module: './src/actions/uib-action-button.js' },
  { tag: 'uib-heading', id: '@ui-base/ui:uib-heading', module: './src/content/uib-heading.js' },
] as const;
// Executable admission remains explicit; configuration comes from the
// installed UI Base definitions rather than a second property schema.
const admittedLayouts = ['stack', 'grid', 'row', 'column', 'splitter', 'accordion'].map(name => ({
  tag: 'uib-' + name, id: nativeUiBaseName + ':uib-' + name,
  module: './src/layout/uib-' + name + '.js',
}));
const admittedDataGrid = { tag: 'uib-data-grid', id: '@ui-base/ui:uib-data-grid', module: './src/data/uib-data-grid.js' } as const;
export const nativeFormsName = '@ui-base/forms';
const forms = ['form', 'textbox', 'textarea', 'email', 'phone', 'number', 'checkbox', 'display-field', 'select', 'date', 'password', 'rich-text', 'field', 'input-group'].map(name => ({
  tag: 'uib-forms-' + name, id: nativeFormsName + ':uib-forms-' + name,
  module: name === 'form' ? './src/uib-forms-form.js' : './src/' + (name === 'display-field' ? 'display/' : ['field', 'input-group'].includes(name) ? 'layout/' : 'controls/') + 'uib-forms-' + name + '.js',
}));

/** Native manifest projection, not a fabricated Platform service manifest.
 * Only an explicit versioned platform-only declaration activates these entries. */
export async function nativeUiBaseEntry(platform: string, declaration?: AppPackageDeclaration, packageName = nativeUiBaseName): Promise<AppPackageListEntry | undefined> {
  if (![nativeUiBaseName, nativeFormsName].includes(packageName)) throw new Error('Unsupported native package.');
  const contracts = packageName === nativeFormsName ? forms : [...admitted, ...admittedLayouts];
  const root = path.join(platform, 'node_modules', packageName);
  const physical = async (file: string) => {
    if ((await lstat(file)).isSymbolicLink() || (await realpath(file)).toLowerCase() !== path.resolve(file).toLowerCase()) throw new NativeUiBasePathError();
  };
  try { await physical(root); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
  const packageFile = path.join(root, 'package.json'), manifestPath = path.join(root, 'ui.component.json');
  await physical(packageFile); await physical(manifestPath);
  const metadata = JSON.parse(await readFile(packageFile, 'utf8'));
  if (metadata.name !== packageName || typeof metadata.version !== 'string') throw new Error('Installed native UI Base package identity is invalid.');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  const components: ComponentManifestEntry[] = [];
  // Existing 0.5.1 installations retain their accepted two-component contract.
  const selectedContracts = packageName === nativeUiBaseName && !isVersionCompatible(metadata.version, '^0.5.2') ? admitted.slice(0, 2)
    : packageName === nativeUiBaseName && !isVersionCompatible(metadata.version, '^0.5.3') ? admitted
    : packageName === nativeFormsName && !isVersionCompatible(metadata.version, '^0.1.5') ? forms.filter(entry => !['uib-forms-date', 'uib-forms-password', 'uib-forms-rich-text', 'uib-forms-field', 'uib-forms-input-group'].includes(entry.tag))
    : packageName === nativeFormsName && !isVersionCompatible(metadata.version, '^0.1.6') ? forms.filter(entry => !['uib-forms-rich-text', 'uib-forms-field', 'uib-forms-input-group'].includes(entry.tag)) : packageName === nativeUiBaseName && isVersionCompatible(metadata.version, '^0.5.5') ? [...contracts, admittedDataGrid] : contracts;
  for (const expected of selectedContracts) {
    const matches = manifest.components?.filter((c: ComponentManifestEntry) => c.tagName === expected.tag) ?? [];
    if (matches.length !== 1) throw new Error('Native component contract is missing or ambiguous.');
    const entry = matches[0];
    if ((entry.identity?.componentId ?? entry.id ?? `${packageName}:${entry.tagName}`) !== expected.id || entry.module !== expected.module) throw new Error('Native component identity or module differs from its admitted contract.');
    await physical(path.resolve(root, expected.module)); components.push(entry);
  }
  const compatible = !!declaration?.version && isVersionCompatible(metadata.version, declaration.version);
  const selected = declaration?.resolution === 'platform-only';
  const enabled = declaration?.enabled === true;
  const valid = !enabled || selected && compatible;
  return { name: packageName, displayName: 'UI Base admitted components', version: metadata.version,
    status: !enabled ? declaration ? 'disabled' : 'available' : valid ? 'enabled' : 'incompatible',
    sourceType: 'platform-node-modules', sourceLabel: 'Installed native UI Base components', manifestPath, packageRoot: root,
    capabilities: [], requiresServices: {}, components, issues: valid ? [] : ['Native UI Base requires an explicit compatible version and platform-only resolution.'],
    appEnabled: enabled, declared: !!declaration, requestedVersion: declaration?.version, resolution: declaration?.resolution ?? 'platform-only',
    resolved: valid, globalAvailable: true, appLocalAvailable: false };
}

export function assertNativeUiBaseModule(modulePath: string, packageName = nativeUiBaseName): void {
  if (!(packageName === nativeFormsName ? forms : [...admitted, ...admittedLayouts, admittedDataGrid]).some(entry => entry.module === modulePath)) throw new Error('Only explicitly admitted native entry modules are available.');
}
