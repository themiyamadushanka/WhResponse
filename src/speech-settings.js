import { mkdir, writeFile, rename, unlink, lstat, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

function privateSettings(home, name, fields) {
  const dir = join(home, '.config', 'whresponse');
  const file = join(dir, name + '.json');
  async function check(path, directory) {
    const info = await lstat(path);
    if (
      !(directory ? info.isDirectory() : info.isFile()) ||
      info.uid !== process.getuid() ||
      info.mode & 0o077
    ) {
      throw Error('Unsafe permissions on ' + path + '. Use owner-only access.');
    }
  }
  return {
    async save(settings) {
      const selected = Object.fromEntries(fields.map((field) => [field, settings[field]]));
      await mkdir(dir, { recursive: true, mode: 0o700 });
      await check(dir, true);
      const temp = join(dir, randomUUID());
      await writeFile(temp, JSON.stringify(selected), { mode: 0o600, flag: 'wx' });
      try {
        await rename(temp, file);
      } catch (error) {
        await unlink(temp);
        throw error;
      }
    },
    async load() {
      await check(dir, true);
      await check(file, false);
      try {
        const data = JSON.parse(await readFile(file, 'utf8'));
        if (fields.every((field) => typeof data[field] === 'string' && data[field])) {
          return Object.fromEntries(fields.map((field) => [field, data[field]]));
        }
      } catch {}
      throw Error(
        'Cannot read ' +
          name +
          ' settings. Run ' +
          (name === 'speech'
            ? 'npm run greet -- --save-key'
            : name === 'gemini'
              ? 'npm run setup-gemini'
              : 'npm run setup-ai'),
      );
    },
  };
}

export function speechSettings(home = homedir()) {
  return privateSettings(home, 'speech', ['key', 'region']);
}

export function aiSettings(home = homedir()) {
  return privateSettings(home, 'openai', [
    'AZURE_OPENAI_ENDPOINT',
    'AZURE_OPENAI_DEPLOYMENT',
    'AZURE_OPENAI_API_KEY',
  ]);
}

export function geminiSettings(home = homedir()) {
  return privateSettings(home, 'gemini', ['key']);
}
