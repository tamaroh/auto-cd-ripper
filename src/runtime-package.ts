import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertPlainLocalPath } from './staging.js';
import { hashFile } from './verification.js';

export interface RuntimeFile { path: string; bytes: number; sha256: string; sourcePath?: string }
export interface RuntimeManifest { version: number; sourceUrl: string; archiveSHA256: string; files: RuntimeFile[] }
const archiveHash = 'ef45665aae6c1c0eb4c0ecd8ecc6bed24f02f3cddf6cfd72d8e5c9bc858bf110';
export async function loadRuntimeManifest(): Promise<RuntimeManifest> {
  const file = fileURLToPath(new URL('../resources/freac-1.1.7-x64-runtime.json', import.meta.url));
  const manifest = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')) as RuntimeManifest;
  if (manifest.archiveSHA256 !== archiveHash || manifest.files?.length !== 21 ||
      manifest.files.find(f => f.path === 'freaccmd.exe')?.sha256 !== '42cb5d046d743385fed6040ae4f0de05a0a655437a342541202283f356990a3c')
    throw new Error('Unrecognized portable archive/runtime identity');
  validateManifest(manifest);
  return manifest;
}
function validateManifest(manifest: RuntimeManifest): void {
  if (manifest.version !== 1 || !Array.isArray(manifest.files) || !manifest.files.length) throw new Error('Invalid runtime manifest');
  const seen = new Set<string>();
  for (const file of manifest.files) {
    if (!/^[A-Za-z0-9_.+-]+(?:\/[A-Za-z0-9_.+-]+)*$/.test(file.path) || file.path.split('/').some(p => p === '..' || p === '.') ||
        seen.has(file.path.toLowerCase()) || !Number.isSafeInteger(file.bytes) || file.bytes <= 0 || !/^[a-f0-9]{64}$/.test(file.sha256))
      throw new Error('Unsafe or duplicate runtime manifest entry');
    if (file.sourcePath !== undefined && !(file.path === 'Ogg.dll' && file.sourcePath === 'codecs/Ogg.dll'))
      throw new Error('Unrecognized runtime source alias');
    seen.add(file.path.toLowerCase());
  }
}
async function verifyFile(root: string, file: RuntimeFile): Promise<void> {
  const absolute = path.join(root, ...file.path.split('/'));
  await assertPlainLocalPath(absolute);
  const info = await lstat(absolute);
  if (!info.isFile() || info.isSymbolicLink() || info.size !== file.bytes || await hashFile(absolute) !== file.sha256)
    throw new Error('Runtime integrity mismatch: ' + file.path);
}
export async function copyPinnedRuntime(source: string, destination: string, profile: string,
  supplied?: RuntimeManifest): Promise<RuntimeManifest> {
  const manifest = supplied ?? await loadRuntimeManifest();
  validateManifest(manifest);
  await assertPlainLocalPath(source); await assertPlainLocalPath(destination);
  await mkdir(destination); // No merge with an existing engine directory.
  for (const file of manifest.files) {
    const sourceFile = { ...file, path: file.sourcePath ?? file.path };
    await verifyFile(source, sourceFile);
    const target = path.join(destination, ...file.path.split('/'));
    await mkdir(path.dirname(target), { recursive: true });
    await assertPlainLocalPath(target);
    await copyFile(path.join(source, ...sourceFile.path.split('/')), target, constants.COPYFILE_EXCL);
    await verifyFile(destination, file); // Check the bytes we will execute/load, not only the source.
  }
  await writeFile(path.join(destination, 'freac.xml'), profile, { flag: 'wx' });
  await verifyRuntimeCopy(destination, profile, manifest);
  return manifest;
}
export async function verifyRuntimeCopy(directory: string, profile: string,
  supplied?: RuntimeManifest): Promise<void> {
  const manifest = supplied ?? await loadRuntimeManifest();
  validateManifest(manifest);
  const allowed = new Set([...manifest.files.map(f => f.path), 'freac.xml']);
  for (const item of await readdir(directory, { recursive: true, withFileTypes: true })) {
    if (item.isSymbolicLink()) throw new Error('Unexpected runtime symlink');
    if (item.isFile() && !allowed.has(path.relative(directory, path.join(item.parentPath, item.name)).replace(/\\/g, '/')))
      throw new Error('Unlisted file in runtime copy');
  }
  for (const file of manifest.files) await verifyFile(directory, file);
  const config = path.join(directory, 'freac.xml');
  await assertPlainLocalPath(config);
  if (await readFile(config, 'utf8') !== profile) throw new Error('Isolated profile changed');
}
