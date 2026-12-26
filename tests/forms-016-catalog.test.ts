import { expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { nativeFormsName, nativeUiBaseEntry } from '../src/server/native-ui-base.js';

it('discovers the packaged 0.1.6 contracts without enabling experimental or administrative components', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'forms-catalog-'));
  try {
    const dest = path.join(root, 'node_modules', '@ui-base', 'forms'); mkdirSync(dest, { recursive: true });
    execFileSync('tar', ['-xzf', path.resolve('vendor/native/ui-base-forms-0.1.6.tgz'), '-C', dest, '--strip-components=1']);
    const result = await nativeUiBaseEntry(root, { enabled: true, version: '^0.1.6', resolution: 'platform-only' }, nativeFormsName);
    const tags = result!.components!.map(c => c.tagName);
    for (const name of ['date', 'password', 'rich-text', 'display-field', 'form', 'field', 'input-group']) expect(tags).toContain(`uib-forms-${name}`);
    expect(tags).not.toContain('uib-forms-wizard'); expect(tags).not.toContain('uib-recent-values-manager');
    expect(result!.version).toBe('0.1.6');
  } finally { rmSync(root, { recursive: true, force: true }); }
});
