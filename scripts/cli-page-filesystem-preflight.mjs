import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

async function writeSynced(file, value) {
  const handle = await fs.open(file, 'wx');
  try {
    await handle.writeFile(value);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

function assertContent(actual, expected) {
  if (actual !== expected) throw new Error('Filesystem read-back did not match.');
}

async function check(name, required, operation) {
  try {
    await operation();
    return { name, required, status: 'PASS' };
  } catch (error) {
    return {
      name,
      required,
      status: required ? 'BLOCKED' : 'WARNING',
      code: error.code ?? 'FILESYSTEM_CHECK_FAILED',
      ...(error.syscall ? { syscall: error.syscall } : {}),
    };
  }
}

// Run the probe under the intended storage parent without reusing an application
// directory. Retain failed probes as evidence.
export async function probePageFilesystem(parent) {
  const resolvedParent = await fs.realpath(parent);
  const root = await fs.mkdtemp(path.join(resolvedParent, 'cli-page-fs-probe-'));
  const source = path.join(root, 'source.txt');
  const replacement = path.join(root, 'replacement.txt');
  const staged = path.join(root, 'staged');
  const published = path.join(root, 'published');
  const capabilities = [
    await check('exclusive-write-sync-read-and-unlink', true, async () => {
      const temporary = path.join(root, 'temporary.txt');
      await writeSynced(temporary, 'probe');
      try {
        await writeSynced(temporary, 'collision');
        throw new Error('Exclusive creation accepted an existing path.');
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
      assertContent(await fs.readFile(temporary, 'utf8'), 'probe');
      await fs.unlink(temporary);
    }),
    await check('same-directory-file-replacement', true, async () => {
      await writeSynced(source, 'before');
      await writeSynced(replacement, 'after');
      await fs.rename(replacement, source);
      assertContent(await fs.readFile(source, 'utf8'), 'after');
    }),
    await check('same-parent-directory-publication', true, async () => {
      await fs.mkdir(staged);
      await writeSynced(path.join(staged, 'source.txt'), 'page source');
      await fs.rename(staged, published);
      assertContent(await fs.readFile(path.join(published, 'source.txt'), 'utf8'), 'page source');
    }),
    await check('hard-link', false, async () => {
      const original = path.join(root, 'hard-link-source.txt');
      const link = path.join(root, 'hard-link.txt');
      await writeSynced(original, 'probe');
      await fs.link(original, link);
      await fs.appendFile(original, ' changed');
      assertContent(await fs.readFile(link, 'utf8'), 'probe changed');
    }),
  ];
  const evidence = {
    formatVersion: 1,
    root,
    storageParent: resolvedParent,
    platform: process.platform,
    osRelease: os.release(),
    node: process.version,
    capabilities,
    status: capabilities.some(({ status }) => status === 'BLOCKED') ? 'BLOCKED' : 'PASS',
  };
  await writeSynced(path.join(root, 'filesystem.json'), JSON.stringify(evidence, null, 2) + '\n');
  return evidence;
}
