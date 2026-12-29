import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { createServer } from 'vite';
import { discoverTemplates, getTemplate } from '../src/server/templates.js';

describe('bundled application template', () => {
  it('discovers the default template and includes creation, build, and preview artifacts', async () => {
    expect((await discoverTemplates()).some(item => item.id === 'standard')).toBe(true);
    const { folder } = await getTemplate('standard');
    for (const file of ['package.json', 'tsconfig.json', 'app.settings.json', 'app-services.json', 'src/main.ts', 'src/pages/index.ts', 'index.html', 'vite.config.js', 'scripts/dev.mjs', 'packages/app-services/package.json', 'packages/app-services/build.mjs', 'packages/app-services/src/index.js']) {
      expect((await stat(path.join(folder, 'files', file))).isFile(), file).toBe(true);
    }
    const pkg = JSON.parse(await readFile(path.join(folder, 'files/package.json'), 'utf8'));
    for (const script of ['dev', 'build', 'build:services', 'start', 'typecheck', 'test']) expect(pkg.scripts[script]).toBeTruthy();
    expect(pkg.devDependencies.vite).toBe('8.4.6');
  });

  it('resolves nested UI Base imports to the application copy', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'template-dedupe-'));
    const ui = path.join(root, 'node_modules/@ui-base/ui');
    const nested = path.join(root, 'node_modules/example/node_modules/@ui-base/ui');
    await Promise.all([mkdir(ui, { recursive: true }), mkdir(nested, { recursive: true })]);
    const pkg = JSON.stringify({ name: '@ui-base/ui', type: 'module', exports: { './heading': './heading.js' } });
    await Promise.all([writeFile(path.join(ui, 'package.json'), pkg), writeFile(path.join(nested, 'package.json'), pkg),
      writeFile(path.join(ui, 'heading.js'), 'export const origin = "application";'), writeFile(path.join(nested, 'heading.js'), 'export const origin = "nested";')]);
    const config = (await import(pathToFileURL(path.resolve('templates/standard/files/vite.config.js')).href)).default;
    const server = await createServer({ configFile: false, root, resolve: config.resolve, server: { middlewareMode: true } });
    try {
      const result = await server.pluginContainer.resolveId('@ui-base/ui/heading', path.join(root, 'node_modules/example/index.js'));
      expect(result?.id.split('?')[0].replaceAll('\\', '/')).toBe(path.join(ui, 'heading.js').replaceAll('\\', '/'));
    } finally { await server.close(); await rm(root, { recursive: true, force: true }); }
  });
});
