// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import { BlobPreconditionFailedError, get, put } from '@vercel/blob';
import { initial, RoomError } from './public-circuit.mjs';

export function blobStorage(path, empty) { return {
  async read() {
    const result = await get(path, {
      access: 'private',
      useCache: false,
      // Compressed delivery gives the JSON a weak ETag that Blob rejects for If-Match.
      // Read the identity representation so the body and strong revision come from one read.
      headers: { 'Accept-Encoding': 'identity' },
      abortSignal: AbortSignal.timeout(6000),
    });
    if (!result) return { version: null, state: empty() };
    if (result.statusCode !== 200 || !result.stream) throw new Error('Tournament store unavailable');
    return { version: result.blob.etag, state: await new Response(result.stream).json() };
  },
  async write(version, state) {
    try {
      await put(path, JSON.stringify(state), {
        access: 'private',
        addRandomSuffix: false,
        contentType: 'application/json',
        allowOverwrite: version !== null,
        ifMatch: version ?? undefined,
        abortSignal: AbortSignal.timeout(6000),
      });
      return true;
    } catch (error) {
      if (
        error instanceof BlobPreconditionFailedError ||
        (version === null && /already exists/i.test(error.message))
      )
        return false;
      throw error;
    }
  },
}; }

export const cloudStorage = blobStorage('tournaments/v2/circuit.json',initial);

export function sqliteStorage(db, id = 1, empty = initial) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS circuit_state (id INTEGER PRIMARY KEY, revision INTEGER, body TEXT NOT NULL)',
  );
  return {
    read() {
      const row = db.prepare('SELECT revision, body FROM circuit_state WHERE id = ?').get(id);
      return row
        ? { version: row.revision, state: JSON.parse(row.body) }
        : { version: null, state: empty() };
    },
    write(version, state) {
      const body = JSON.stringify(state);
      const result =
        version === null
          ? db.prepare('INSERT OR IGNORE INTO circuit_state VALUES (?,1,?)').run(id,body)
          : db
              .prepare('UPDATE circuit_state SET revision=revision+1,body=? WHERE id=? AND revision=?')
              .run(body, id, version);
      return result.changes === 1;
    },
  };
}

export async function transaction(storage, apply) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const { state, version } = await storage.read();
    const { value, changed } = await apply(state);
    if (!changed || (await storage.write(version, state))) return value;
  }
  throw new RoomError(409, 'Concurrent table update. Refresh and retry.');
}
