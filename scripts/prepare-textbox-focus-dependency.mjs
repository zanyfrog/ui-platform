// Reproduce Pilot 3A in the existing vendored Forms dependency without npm install.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';

const commit = '8065d9db2f353714ef78d73a59fff72fc721b114';
const sourceRepository = process.argv[2] ?? 'C:/Projects/Modular/ui-base';
const modulePath = 'src/controls/uib-forms-textbox.js';
const accepted = execFileSync('git', ['-C', sourceRepository, 'show', `${commit}:packages/ui-base-forms/${modulePath}`]);
const archivePath = 'vendor/native/ui-base-forms-0.1.2.tgz';
const original = readFileSync(archivePath), tar = gunzipSync(original);
let offset = 0, found = false, archive = original;
while (offset + 512 <= tar.length && tar[offset] !== 0) {
  const header = tar.subarray(offset, offset + 512);
  const name = header.subarray(0, 100).toString().replace(/\0.*$/, '');
  const size = parseInt(header.subarray(124, 136).toString().replace(/\0.*$/, '').trim(), 8);
  const next = offset + 512 + Math.ceil(size / 512) * 512;
  if (name === `package/${modulePath}`) {
    found = true;
    if (!tar.subarray(offset + 512, offset + 512 + size).equals(accepted)) {
      const replacementHeader = Buffer.from(header);
      replacementHeader.write(accepted.length.toString(8).padStart(11, '0') + '\0', 124, 12, 'ascii');
      replacementHeader.fill(32, 148, 156);
      const checksum = replacementHeader.reduce((sum, value) => sum + value, 0);
      replacementHeader.write(checksum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii');
      const padding = Buffer.alloc((512 - accepted.length % 512) % 512);
      archive = gzipSync(Buffer.concat([tar.subarray(0, offset), replacementHeader, accepted, padding, tar.subarray(next)]));
    }
    break;
  }
  offset = next;
}
if (!found) throw Error('Textbox archive entry not found.');
const integrity = bytes => 'sha512-' + createHash('sha512').update(bytes).digest('base64');
const lockPath = 'package-lock.json', lock = readFileSync(lockPath, 'utf8');
const oldIntegrity = integrity(original), newIntegrity = integrity(archive);
const record = JSON.parse(lock).packages['node_modules/@ui-base/forms'];
if (record.version !== '0.1.2' || record.resolved !== `file:${archivePath}` || record.integrity !== oldIntegrity) throw Error('Unexpected Forms provenance.');
if (oldIntegrity !== newIntegrity) {
  writeFileSync(archivePath, archive);
  writeFileSync(lockPath, lock.replace(oldIntegrity, newIntegrity));
}
writeFileSync(`node_modules/@ui-base/forms/${modulePath}`, accepted);
console.log(`Forms 0.1.2: only ${modulePath} replaced with ${commit}; dependency path unchanged.`);
