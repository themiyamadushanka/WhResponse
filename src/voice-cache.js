import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

const day = 86400000;
const memoryLimit = 4 * 1024 * 1024;
const diskLimit = 128 * 1024 * 1024;
export function voiceCache(dir) {
  const memory = new Map();
  let bytes = 0;
  function remove(id) {
    if (memory.has(id)) bytes -= memory.get(id).pcm.length;
    memory.delete(id);
  }
  function remember(id, pcm, created) {
    if (pcm.length > memoryLimit) return;
    remove(id);
    while (bytes + pcm.length > memoryLimit) remove(memory.keys().next().value);
    memory.set(id, { pcm, created });
    bytes += pcm.length;
  }
  async function prune() {
    const files = [];
    for (const name of await readdir(dir)) {
      if (!/^[a-f0-9]{64}\.pcm$/.test(name)) continue;
      const path = join(dir, name);
      const info = await stat(path).catch(() => null);
      if (info) files.push({ path, ...info });
    }
    let total = 0;
    for (const file of files.sort((a, b) => b.mtimeMs - a.mtimeMs)) {
      if (Date.now() - file.mtimeMs >= day || total + file.size > diskLimit)
        await unlink(file.path).catch(() => {});
      else total += file.size;
    }
  }
  let writes = prune().catch(() => {});
  async function get(id) {
    const hit = memory.get(id);
    if (hit && Date.now() - hit.created < day) {
      remember(id, hit.pcm, hit.created);
      return hit.pcm;
    }
    remove(id);
    const file = join(dir, id + '.pcm');
    try {
      const { mtimeMs, size } = await stat(file);
      if (Date.now() - mtimeMs >= day || !size || size % 2 || size > 8388608) return;
      const pcm = await readFile(file);
      if (pcm.length !== size) return;
      remember(id, pcm, mtimeMs);
      return pcm;
    } catch {
      /* missing or unavailable disk */
    }
  }
  function put(id, pcm) {
    remember(id, pcm, Date.now());
    const temp = join(dir, randomUUID() + '.tmp');
    writes = writes
      .then(async () => {
        await mkdir(dir, { recursive: true, mode: 0o700 });
        await writeFile(temp, pcm, { mode: 0o600, flag: 'wx' });
        await rename(temp, join(dir, id + '.pcm'));
        await prune();
      })
      .catch(() => unlink(temp).catch(() => {}));
    return writes;
  }
  return { get, put };
}
