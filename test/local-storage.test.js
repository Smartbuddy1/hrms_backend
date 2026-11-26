import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkStorageConfiguration, newObjectKey, uploadObject, readObject, removeObject } from '../src/services/s3.js';

test('local private storage round trip, duplicate protection, traversal rejection and delete', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'hrms-storage-'));
  const oldMode = process.env.DOCUMENT_STORAGE;
  const oldDir = process.env.LOCAL_UPLOAD_DIR;
  process.env.DOCUMENT_STORAGE = 'local';
  process.env.LOCAL_UPLOAD_DIR = directory;
  try {
    await checkStorageConfiguration();
    const key = newObjectKey();
    const file = { content: Buffer.from('fictional document'), mime_type: 'application/pdf' };
    await uploadObject(key, file);
    assert.deepEqual(await readObject(key), file.content);
    await assert.rejects(uploadObject(key, file), { code: 'EEXIST' });
    await assert.rejects(readObject('local/../../.env'), { status: 400 });
    await removeObject(key);
    await assert.rejects(readObject(key), { code: 'ENOENT' });
    await removeObject(key);
  } finally {
    if (oldMode === undefined) delete process.env.DOCUMENT_STORAGE; else process.env.DOCUMENT_STORAGE = oldMode;
    if (oldDir === undefined) delete process.env.LOCAL_UPLOAD_DIR; else process.env.LOCAL_UPLOAD_DIR = oldDir;
    await rm(directory, { recursive: true });
  }
});
