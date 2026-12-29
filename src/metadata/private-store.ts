import {createHash,randomUUID} from 'node:crypto';
import {lstat,mkdir,mkdtemp,open,readFile,realpath,rename,unlink} from 'node:fs/promises';
import path from 'node:path';
import {assertPlainLocalPath} from '../staging.js';

export const digest = (bytes: Uint8Array|string): string => createHash('sha256').update(bytes).digest('hex');
/** Cooperative local paths only. This is not a Windows ACL or arbitrary-reparse-tag proof. */
export async function plain(value: string): Promise<string> {
  const file = await assertPlainLocalPath(value), root = path.parse(file).root;
  if (file.slice(root.length).includes(':') || file.slice(root.length).split(path.sep).some(p=>/[. ]$/.test(p)))
    throw new Error('Unsupported local path alias');
  const canonical = await realpath(file);
  if (canonical.toLowerCase() !== file.toLowerCase()) throw new Error('Path changed through reparse point');
  const stat = await lstat(file);
  if (stat.isSymbolicLink() || stat.isFile() && stat.nlink !== 1) throw new Error('Linked input/output rejected');
  return file;
}
export async function directory(file: string): Promise<string> {
  await assertPlainLocalPath(file);
  await mkdir(file,{recursive:true,mode:0o700});
  if (!(await lstat(await plain(file))).isDirectory()) throw new Error('Directory required');
  return file;
}
export async function writeNew(file: string,value: unknown): Promise<void> {
  await plain(path.dirname(file));
  const handle = await open(file,'wx',0o600);
  try {await handle.writeFile(JSON.stringify(value)+'\n');await handle.sync();}
  finally {await handle.close();}
}
export class MetadataJob {
  private constructor(readonly directory: string) {}
  static async create(root: string): Promise<MetadataJob> {
    await directory(root);
    return new MetadataJob(await mkdtemp(path.join(root,'metadata-')));
  }
  async save(name: string,value: unknown): Promise<void> {
    if (!/^[a-z][a-z0-9-]*\.json$/.test(name)) throw new Error('Invalid evidence name');
    await plain(this.directory);
    await writeNew(path.join(this.directory,name),value);
  }
}

/** All cooperating processes must share this root. Crash/unknown closure never expires a lease. */
export class MusicBrainzLease {
  private readonly wallStart=Date.now();
  private readonly monoStart=performance.now();
  private releaseAfter=0;
  private constructor(private readonly root: string,private readonly token: string) {}
  private clock():number{
    const wall=Date.now();
    if(Math.abs((wall-this.wallStart)-(performance.now()-this.monoStart))>250)throw new Error('Clock discontinuity: retain lease');
    return wall;
  }
  static async acquire(root: string): Promise<MusicBrainzLease> {
    await directory(root);
    const token = randomUUID();
    await writeNew(path.join(root,'musicbrainz.lease'),{token,pid:process.pid});
    return new MusicBrainzLease(root,token);
  }
  async release(): Promise<void> {
    this.clock();
    if(this.releaseAfter-performance.now()>1500)throw new Error('Long cooldown: retain lease for review');
    while(performance.now()<this.releaseAfter){
      await new Promise(resolve=>setTimeout(resolve,Math.min(100,this.releaseAfter-performance.now())));this.clock();
    }
    const file = await plain(path.join(this.root,'musicbrainz.lease'));
    if((await lstat(file)).size>256)throw new Error('Invalid lease');
    if (JSON.parse(await readFile(file,'utf8')).token !== this.token) throw new Error('Lease ownership changed');
    this.clock();
    await unlink(file);
  }
  async reserve(signal: AbortSignal): Promise<void> {
    const rate = path.join(this.root,'rate.json');
    let next = 0;
    try {
      const file = await plain(rate), info = await lstat(file);
      if (info.size > 128) throw new Error('Invalid rate record');
      const value: unknown = JSON.parse(await readFile(file,'utf8'));
      next = (value as {notBefore:number}).notBefore;
      if (!Number.isSafeInteger(next) || next < 0) throw new Error('Invalid rate record');
    } catch(e) {if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;}
    while (this.clock() < next || performance.now()<this.releaseAfter) {
      signal.throwIfAborted();
      await new Promise<void>((resolve,reject)=>{
        const cancel = () => {clearTimeout(timer);signal.removeEventListener('abort',cancel);reject(new Error('Rate wait stopped'));};
        const timer = setTimeout(()=>{signal.removeEventListener('abort',cancel);resolve();},Math.max(1,Math.min(100,Math.max(next-this.clock(),this.releaseAfter-performance.now()))));
        signal.addEventListener('abort',cancel,{once:true});
      });
    }
    signal.throwIfAborted();
    await this.cooldown(this.clock()+1100);
    signal.throwIfAborted();
  }
  async cooldown(notBefore: number): Promise<void> {
    const monoBound=performance.now()+Math.max(1100,notBefore-this.clock());
    await plain(this.root);
    if (!Number.isSafeInteger(notBefore) || notBefore < 0) throw new Error('Invalid cooldown');
    const temporary = path.join(this.root,`rate-${randomUUID()}.json`), rate = path.join(this.root,'rate.json');
    await writeNew(temporary,{notBefore});
    try {await plain(rate);} catch(e) {if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;}
    await rename(temporary,rate); // Exclusive lease; interrupted temp remains as private evidence.
    this.clock();this.releaseAfter=Math.max(this.releaseAfter,monoBound);
  }
}
