import { get, list, put } from '@vercel/blob';
import { randomUUID } from 'node:crypto';
import { link, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const PAGE_SIZE = 10;
const PREFIX = 'feedback-imports/v1';
const KEY = /^[a-f0-9]{64}$/;

function directory(department) {
  if (department !== 'it' && department !== 'core') throw new TypeError('Invalid department');
  return `${PREFIX}/${department}`;
}

function filename(id) {
  if (!KEY.test(id)) throw new TypeError('Invalid import ID');
  return `${id}.json`;
}

function createBlobStore(token) {
  const options = { token, access: 'private' };

  async function read(name) {
    const file = await get(name, { ...options, useCache: true });
    return file?.stream ? new Response(file.stream).json() : null;
  }

  return {
    async save(bundle) {
      const name = `${directory(bundle.department)}/${filename(bundle.id)}`;
      try {
        await put(name, JSON.stringify(bundle), {
          ...options,
          contentType: 'application/json',
          addRandomSuffix: false,
          allowOverwrite: false,
        });
        return { bundle, duplicate: false };
      } catch (error) {
        // An earlier request may have committed this same source before its response was returned.
        const existing = await read(name).catch(() => null);
        if (existing?.id === bundle.id) return { bundle: existing, duplicate: true };
        throw error;
      }
    },

    async page(department, cursor) {
      const result = await list({ token, prefix: `${directory(department)}/`, limit: PAGE_SIZE, cursor });
      const bundles = await Promise.all(result.blobs.map(({ pathname }) => read(pathname)));
      if (bundles.some((bundle) => !bundle)) throw new Error('Could not read one or more approved imports');
      return { bundles, cursor: result.hasMore ? result.cursor : null };
    },
  };
}

function createFileStore(root) {
  return {
    async save(bundle) {
      const folder = join(root, directory(bundle.department));
      await mkdir(folder, { recursive: true, mode: 0o700 });
      const target = join(folder, filename(bundle.id));
      const temporary = join(folder, `.${randomUUID()}.tmp`);
      try {
        await writeFile(temporary, JSON.stringify(bundle), { mode: 0o600, flag: 'wx' });
        await link(temporary, target);
        return { bundle, duplicate: false };
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        return { bundle: JSON.parse(await readFile(target, 'utf8')), duplicate: true };
      } finally {
        await rm(temporary, { force: true });
      }
    },

    async page(department, cursor) {
      const folder = join(root, directory(department));
      const files = await readdir(folder).catch((error) => {
        if (error.code === 'ENOENT') return [];
        throw error;
      });
      const valid = files.filter((name) => name.endsWith('.json') && KEY.test(name.slice(0, -5))).sort();
      const remaining = cursor ? valid.filter((name) => name > cursor) : valid;
      const page = remaining.slice(0, PAGE_SIZE);
      const bundles = await Promise.all(page.map(async (name) => JSON.parse(await readFile(join(folder, name), 'utf8'))));
      return { bundles, cursor: remaining.length > PAGE_SIZE ? page.at(-1) : null };
    },
  };
}

export function openImportStore(env = process.env) {
  if (env.BLOB_READ_WRITE_TOKEN) return createBlobStore(env.BLOB_READ_WRITE_TOKEN);
  if (!env.VERCEL && env.FEEDBACK_STORAGE_DIR) return createFileStore(env.FEEDBACK_STORAGE_DIR);
  return null;
}
