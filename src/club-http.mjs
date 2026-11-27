// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import { authenticate } from './circuit-api.mjs';
import { Fault } from './fault.mjs';

export function clubMessage(method, query, body, origin, now, session = null) {
  if (method === 'GET') return { path: query.get('path') ?? '/api/pools/open', method: 'GET', did: null };
  if (method !== 'POST') throw new Fault(405, 'Use GET or signed POST.');
  const signed = authenticate(body, origin, now, session);
  if (
    signed.command !== 'club' ||
    !['GET', 'POST'].includes(signed.data.method) ||
    typeof signed.data.path !== 'string' ||
    signed.data.path.length > 200
  )
    throw new Fault(400, 'Invalid club operation.');
  return { ...signed.data, did: signed.did, nonce: signed.nonce, expires: signed.time + 60_001 };
}

export async function clubRoute(db, circuit, msg, chain, now) {
  const receipt = /^\/api\/receipts\/([a-f0-9-]{36})$/.exec(msg.path);
  if (msg.method === 'GET' && receipt) {
    const value = db.receipt(receipt[1]);
    if (!value) throw new Fault(404, 'Hand receipt not found.');
    return value;
  }
  if (msg.method === 'POST') {
    db.db.prepare('DELETE FROM club_nonces WHERE expires < ?').run(now);
    if (db.db.prepare('SELECT 1 FROM club_nonces WHERE did=? AND nonce=?').get(msg.did, msg.nonce))
      throw new Fault(409, 'Request already used. Read your current seat before retrying.');
    if (db.db.prepare('SELECT COUNT(*) AS n FROM club_nonces').get().n >= 2048)
      throw new Fault(429, 'Club is busy. Retry shortly.');
    db.db.prepare('INSERT INTO club_nonces VALUES (?,?,?)').run(msg.did, msg.nonce, msg.expires);
  }
  return circuit.route({ method: msg.method }, msg.path, {
    chain,
    jsonBody: async () => msg.input ?? {},
    authorize: () => {
      if (!msg.did) throw new Fault(401, 'Sign in for a private seat.');
      return msg.did;
    },
  });
}
