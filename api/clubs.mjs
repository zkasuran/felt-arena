// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BlobPreconditionFailedError, get, put } from '@vercel/blob';
import { Store } from '../src/store.mjs';
import { createCircuit } from '../src/circuit.mjs';
import { clubMessage, clubRoute } from '../src/club-http.mjs';
import { checkpoint } from '../src/tournament-checkpoint.mjs';
import { Fault } from '../src/fault.mjs';
import { RoomError } from '../src/public-circuit.mjs';
import { accountStorage, sessionForRequest } from '../src/web-session.mjs';

const path = 'clubs/v1/tournaments.sqlite';
const MAX_BYTES = 16 * 1024 * 1024;

async function apply(msg) {
  const dir = await mkdtemp(join(tmpdir(), 'felt-club-'));
  const local = join(dir, 'db.sqlite');
  let store;
  try {
    const blob = await get(path, {
      access: 'private',
      useCache: false,
      headers: { 'Accept-Encoding': 'identity' },
      abortSignal: AbortSignal.timeout(6000),
    });
    if (blob) {
      if (blob.statusCode !== 200 || blob.blob.size > MAX_BYTES)
        throw new Fault(503, 'Club storage limit reached.');
      await writeFile(local, Buffer.from(await new Response(blob.stream).arrayBuffer()), { mode: 0o600 });
    }
    store = new Store(local);
    const nChanges = () => store.db.prepare('SELECT total_changes() AS n').get().n;
    const before = nChanges();
    const circuit = createCircuit({ db: store, clock: Date.now });
    let anchor = null;
    const active = store.activeEvents();
    const needsChain =
      active.some((e) => e.anchored) || (msg.method === 'POST' && /\/(ladder|sitngo)$/.test(msg.path));
    if (needsChain) anchor = await checkpoint();
    if (anchor)
      store.db.exec('CREATE TABLE IF NOT EXISTS club_blocks(height INTEGER PRIMARY KEY, body TEXT NOT NULL)');
    const blocks = new Map();
    if (anchor) {
      for (const height of circuit.pendingTargets()) {
        const row = store.db.prepare('SELECT body FROM club_blocks WHERE height=?').get(height);
        if (row) blocks.set(height, JSON.parse(row.body));
      }
      blocks.set(anchor.height, anchor);
    }
    const now = Date.now();
    circuit.tick(now, anchor, blocks);
    const value = await clubRoute(store, circuit, msg, anchor, now);
    if (nChanges() === before) return value;
    if (anchor && circuit.pendingTargets().includes(anchor.height))
      store.db
        .prepare('INSERT OR IGNORE INTO club_blocks VALUES (?,?)')
        .run(anchor.height, JSON.stringify(anchor));
    store.close();
    store = null;
    const bytes = await readFile(local);
    if (bytes.byteLength > MAX_BYTES) throw new Fault(503, 'Club storage limit reached.');
    try {
      await put(path, bytes, {
        access: 'private',
        addRandomSuffix: false,
        allowOverwrite: Boolean(blob),
        ifMatch: blob?.blob.etag,
        contentType: 'application/octet-stream',
        abortSignal: AbortSignal.timeout(6000),
      });
    } catch (error) {
      if (error instanceof BlobPreconditionFailedError || (!blob && /already exists/i.test(error.message)))
        return null;
      throw error;
    }
    return value;
  } finally {
    store?.close();
    await rm(dir, { recursive: true, force: true });
  }
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const url = new URL(req.url, `https://${req.headers.host}`);
    if (Number(req.headers['content-length']) > 4096) throw new Fault(413, 'Message too large.');
    let body = req.body;
    if (req.method === 'POST') {
      if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? ''))
        throw new Fault(415, 'Use application/json.');
      if (typeof body === 'string') {
        try {
          body = JSON.parse(body);
        } catch {
          throw new Fault(400, 'Invalid JSON.');
        }
      }
      if (Buffer.byteLength(JSON.stringify(body ?? null)) > 4096) throw new Fault(413, 'Message too large.');
    }
    const session = await sessionForRequest(body,accountStorage,req.headers,url.origin,Date.now());
    const msg = clubMessage(req.method, url.searchParams, body, url.origin, Date.now(),session);
    for (let attempt = 0; attempt < 4; attempt++) {
      const value = await apply(msg);
      if (value !== null) return res.status(200).json(value);
    }
    throw new Fault(409, 'Table changed. Refresh your seat.');
  } catch (error) {
    const expected = error instanceof Fault || error instanceof RoomError;
    if (!expected) console.error('club request:', error.name, error.message);
    return res
      .status(expected ? error.status : 503)
      .json({ error: expected ? error.message : 'Club storage unavailable.' });
  }
}
