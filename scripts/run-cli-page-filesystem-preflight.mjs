import { lstat, readdir, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { probePageFilesystem } from './cli-page-filesystem-preflight.mjs';

async function disposableParent(input) {
  const temp = path.resolve(tmpdir());
  const resolvedTemp = await realpath(temp);
  const parent = path.resolve(input);
  const parentLocation = path.dirname(parent);
  const unsafe = () => new Error('Use an existing empty directory directly under the system temporary directory. Links and junctions are not supported.');
  if (!path.isAbsolute(input) || ![temp, resolvedTemp].some(root => path.relative(root, parentLocation) === '')) {
    throw unsafe();
  }
  if (!(await lstat(parent)).isDirectory()) throw unsafe();
  const resolvedParent = await realpath(parent);
  const checkout = await realpath(fileURLToPath(new URL('..', import.meta.url)));
  const relativeToCheckout = path.relative(checkout, resolvedParent);
  const insideCheckout = relativeToCheckout === '' ||
    (relativeToCheckout !== '..' && !relativeToCheckout.startsWith('..' + path.sep) && !path.isAbsolute(relativeToCheckout));
  if (insideCheckout || path.relative(resolvedTemp, path.dirname(resolvedParent)) !== '' ||
      (await readdir(resolvedParent)).length !== 0) {
    throw unsafe();
  }
  return resolvedParent;
}

try {
  const [option, input, ...extra] = process.argv.slice(2);
  if (option !== '--storage-parent' || !input || extra.length !== 0) {
    throw new Error('Usage: node scripts/run-cli-page-filesystem-preflight.mjs --storage-parent <absolute empty directory under system temp>');
  }
  const evidence = await probePageFilesystem(await disposableParent(input));
  console.log(JSON.stringify(evidence, null, 2));
  if (evidence.status === 'BLOCKED') process.exitCode = 1;
} catch (error) {
  console.log(JSON.stringify({
    formatVersion: 1,
    status: 'BLOCKED',
    error: { code: error.code ?? 'FILESYSTEM_PREFLIGHT_REJECTED', message: error.message },
  }, null, 2));
  process.exitCode = 1;
}
