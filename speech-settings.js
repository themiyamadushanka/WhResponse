import {mkdir,writeFile,rename,unlink,lstat,readFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';

export function speechSettings(home=homedir()) {
  const dir=join(home,'.config','whresponse');
  const file=join(dir,'speech.json');
  async function check(path,directory) {
    const info=await lstat(path);
    if (!(directory ? info.isDirectory() : info.isFile()) ||
        info.uid!==process.getuid() || (info.mode & 0o077)) {
      throw Error('Unsafe permissions on '+path+'. Use owner-only access.');
    }
  }
  return {
    async save({key,region}) {
      await mkdir(dir,{recursive:true,mode:0o700});
      await check(dir,true);
      const temp=join(dir,randomUUID());
      await writeFile(temp,JSON.stringify({key,region}),{mode:0o600,flag:'wx'});
      try { await rename(temp,file); }
      catch(error) { await unlink(temp); throw error; }
    },
    async load() {
      await check(dir,true);
      await check(file,false);
      try {
        const {key,region}=JSON.parse(await readFile(file,'utf8'));
        if (typeof key==='string' && key && typeof region==='string' && region) return {key,region};
      } catch {}
      throw Error('Cannot read saved speech settings. Run npm run greet -- --save-key');
    }
  };
}
