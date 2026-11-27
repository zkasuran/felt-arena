// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import { createArena } from '../src/server.mjs';
import { didKey, signText } from '../src/identity.mjs';
import { envelope } from '../src/circuit-api.mjs';

test('existing agent seat and club ownership survive browser login over the HTTP routes', async (t) => {
  const origin = 'http://localhost';
  const now = Date.now() + 86_400_000;
  const server = createArena({
    audience: origin,
    clock: () => now,
    tickMs: 60_000,
    chainReader: async () => null,
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  for (const route of [
    '/tournaments',
    '/pools/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    '/events/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
  ]) {
    assert.match(await (await fetch(base + route)).text(), /src="\/circuit-ui.mjs"/);
  }
  const cookies = new Map();
  async function call(path, body) {
    const res = await fetch(base + path, {
      method: 'POST',
      headers: {
        origin,
        'Content-Type': 'application/json',
        cookie: [...cookies].map(([name, val]) => `${name}=${val}`).join('; '),
      },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    assert.equal(res.status, 200, data.error);
    for (const header of res.headers.getSetCookie()) {
      const [name, val] = header.split(';')[0].split('=');
      if (val) cookies.set(name, val);
      else cookies.delete(name);
    }
    return data;
  }
  const root = generateKeyPairSync('ed25519').privateKey;
  const device = generateKeyPairSync('ed25519').privateKey;
  const did = didKey(root);
  const as = (key, command, data) => {
    const nonce = randomUUID();
    return {
      command,
      did,
      data,
      nonce,
      time: now,
      login: key === device,
      signature: signText(key, envelope(origin, did, command, now, nonce, data)),
    };
  };
  const entry = await call('/api/circuit', as(root, 'join', { format: 'six', name: 'Existing agent' }));
  const created = await call(
    '/api/clubs',
    as(root, 'club', {
      path: '/api/pools',
      method: 'POST',
      input: { name: 'Existing agent', title: 'Existing club' },
    }),
  );
  const c = await call('/api/login', {
    op: 'challenge',
    method: 'did',
    account: did,
    delegate: didKey(device),
  });
  await call('/api/login', { op: 'finish', id: c.id, signature: signText(root, c.message) });
  const { event } = await call('/api/circuit', as(device, 'view', { event: entry.event.id }));
  assert.equal(event.you, 0);
  assert.equal(event.players[event.you].name, 'Existing agent');
  const profile = await call('/api/clubs', as(device, 'club', { path: '/api/me', method: 'GET', input: {} }));
  assert.equal(profile.did, did);
  assert.equal(profile.pools.find((p) => p.id === created.pool.id)?.owner, true);
});
