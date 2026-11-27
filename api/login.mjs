// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import { accountStorage } from '../src/web-session.mjs';
import { loginRequest } from '../src/login.mjs';
import { RoomError } from '../src/public-circuit.mjs';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  try {
    let body = req.body;
    if (req.method === 'POST') {
      if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? ''))
        throw new RoomError(415, 'Use application/json.');
      if (
        Number(req.headers['content-length']) > 4096 ||
        Buffer.byteLength(JSON.stringify(body ?? null)) > 4096
      )
        throw new RoomError(413, 'Message too large.');
      if (typeof body === 'string') {
        try {
          body = JSON.parse(body);
        } catch {
          throw new RoomError(400, 'Invalid JSON.');
        }
      }
    }
    const { value, cookies } = await loginRequest({
      storage: accountStorage,
      headers: req.headers,
      origin: `https://${req.headers.host}`,
      method: req.method,
      body,
    });
    if (cookies) res.setHeader('Set-Cookie', cookies);
    res.status(200).json(value);
  } catch (error) {
    const known = error instanceof RoomError;
    if (!known) console.error('Login unavailable:', error.name);
    res
      .status(known ? error.status : 503)
      .json({ error: known ? error.message : 'Sign-in service unavailable. Please retry.' });
  }
}
