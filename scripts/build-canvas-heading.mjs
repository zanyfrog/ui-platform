import { build } from 'esbuild';
import { writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const requireFromPlatform = createRequire(resolve(root, 'package.json'));
const output = process.argv[2] ? resolve(process.argv[2]) : resolve(root, 'src/client/visual-artifacts/canvas-heading-bundle.js');
const result = await build({
  absWorkingDir: root,
  entryPoints: ['src/client/visual-artifacts/canvas-heading-entry.js'],
  bundle: true, format: 'iife', outfile: output, metafile: true, write: false,
  plugins: [{ name: 'platform-ui-base', setup(builder) {
    builder.onResolve({ filter: /^@ui-base\/ui(?:\/.*)?$/ }, args => ({ path: requireFromPlatform.resolve(args.path) }));
  } }],
});
const headings = Object.keys(result.metafile.inputs).filter(name => name.replaceAll('\\', '/').endsWith('/src/content/uib-heading.js'));
if (headings.length !== 1 || !headings[0].replaceAll('\\', '/').includes('node_modules/@ui-base/ui/')) throw new Error(`Expected one Platform-installed Heading module, got ${JSON.stringify(headings)}`);
await writeFile(output, result.outputFiles[0].contents);
console.log(JSON.stringify({ output, heading: headings[0] }));
