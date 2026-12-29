import { expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

it('reproduces the Canvas bundle with exactly one installed responsive Heading', () => {
  const root = process.cwd(), temp = mkdtempSync(path.join(tmpdir(), 'canvas-bundle-'));
  try {
    const one = path.join(temp, 'one.js'), two = path.join(temp, 'two.js');
    for (const file of [one, two]) execFileSync(process.execPath, [path.join(root, 'scripts/build-canvas-heading.mjs'), file], { cwd: root });
    const bundle = readFileSync(one, 'utf8');
    expect(readFileSync(two, 'utf8')).toBe(bundle);
    expect(readFileSync(path.join(root, 'src/client/visual-artifacts/canvas-heading-bundle.js'), 'utf8')).toBe(bundle);
    expect(bundle.match(/\/\/ .*\/src\/content\/uib-heading\.js/g)).toHaveLength(1);
    expect(bundle).toContain('clamp(1rem,8vw,var(--uib-heading-level-size))');
    expect(bundle).not.toContain('line-height:var(--uib-heading-line-height,.95)');
  } finally { rmSync(temp, { recursive: true, force: true }); }
});
