// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import { circuitRequest } from '../src/circuit-api.mjs';
import { cloudProfileStorage } from '../src/agent-profile.mjs';
import { cloudStorage } from '../src/circuit-storage.mjs';
import { RoomError } from '../src/public-circuit.mjs';
import { accountStorage, sessionForRequest } from '../src/web-session.mjs';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  try {
    const url = new URL(req.url, `https://${req.headers.host}`);
    let body;
    if (req.method === 'POST') {
      if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? ''))
        throw new RoomError(415, 'Use application/json.');
      if (Number(req.headers['content-length']) > 4096) throw new RoomError(413, 'Message too large.');
      body = req.body;
      if (typeof body === 'string') {
        try {
          body = JSON.parse(body);
        } catch {
          throw new RoomError(400, 'Invalid JSON.');
        }
      }
      if (Buffer.byteLength(JSON.stringify(body ?? null)) > 4096)
        throw new RoomError(413, 'Message too large.');
    }
    const value = await circuitRequest({
      storage: cloudStorage,
      profileStorage: cloudProfileStorage,
      origin: url.origin,
      method: req.method,
      query: url.searchParams,
      body,
      session: await sessionForRequest(body,accountStorage,req.headers,url.origin,Date.now()),
    });
    res.status(200).json(value);
  } catch (error) {
    if (!(error instanceof RoomError)) console.error('circuit:', error.name, error.message);
    res
      .status(error instanceof RoomError ? error.status : 503)
      .json({
        error: error instanceof RoomError ? error.message : 'Tournament storage unavailable. Retry shortly.',
      });
  }
}
