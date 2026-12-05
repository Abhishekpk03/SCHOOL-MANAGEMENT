import { createHash } from 'node:crypto';
import { link, mkdir, mkdtemp, rm, rmdir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { DatabaseSync, backup } from 'node:sqlite';

export async function copyDatabase(source: string, target: string) {
  if (!(await stat(source)).isFile()) throw Error('The source must be an existing database file.');
  await mkdir(dirname(target), {recursive:true});
  const staging = await mkdtemp(join(dirname(target), '.classweave-backup-'));
  const copyPath = join(staging, 'snapshot.db');
  try {
    const original = new DatabaseSync(source, {readOnly:true});
    try { await backup(original, copyPath); } finally { original.close(); }
    const copy = new DatabaseSync(copyPath, {readOnly:true});
    try {
      if (copy.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok') throw Error('The SQLite copy failed its integrity check.');
    } finally { copy.close(); }
    await link(copyPath, target);
  } finally {
    for (const suffix of ['', '-wal', '-shm', '-journal']) await rm(copyPath+suffix, {force:true});
    await rmdir(staging);
  }
}

export async function databasePath(configured: string | undefined, demo: boolean) {
  if (!configured) return demo ? 'data/classweave-local-demo.db' : 'data/schoolos.db';
  if (!demo || !/^classweave-combined-[a-f\d-]+\.db$/i.test(basename(configured))) return configured;
  const source = resolve(configured);
  if (relative(tmpdir(), dirname(source)) !== '') return configured;
  const suffix = createHash('sha256').update(source).digest('hex').slice(0,12);
  const target = resolve('data', 'classweave-local-' + suffix + '.db');
  try {
    if ((await stat(target)).isFile()) return target;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  try {
    await copyDatabase(source, target);
    console.log('Verified demo database migrated to ' + target + '. The source file was preserved.');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
  return target;
}
