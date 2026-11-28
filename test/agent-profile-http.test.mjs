// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import { PRESETS } from '../public/strategy-presets.mjs';
import { envelope } from '../src/circuit-api.mjs';
import { didKey, signText } from '../src/identity.mjs';
import { createArena } from '../src/server.mjs';

test('an account owns one revisioned strategy across independent signed HTTP clients', async (t) => {
  const origin = 'https://arena.example';
  const server = createArena({ audience: origin, tickMs: 1_000_000 });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((done) => server.close(done)));
  const url = `http://127.0.0.1:${server.address().port}/api/circuit`;
  const player = generateKeyPairSync('ed25519').privateKey;
  const guest = generateKeyPairSync('ed25519').privateKey;

  async function send(key, command, data, nonce = randomUUID()) {
    const did = didKey(key);
    const time = Date.now();
    const signature = signText(key, envelope(origin, did, command, time, nonce, data));
    const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ command, data, did, time, nonce, signature }) });
    return { status: response.status, body: await response.json() };
  }

  const first = { revision: 0, strategy: PRESETS[0].strategy };
  assert.deepEqual((await send(player, 'agent-get', {})).body, { profile: null });
  const nonce = randomUUID();
  const saved = await send(player, 'agent-save', first, nonce);
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.body.profile, { revision: 1, strategy: first.strategy });
  assert.deepEqual((await send(guest, 'agent-get', {})).body, { profile: null });
  assert.equal((await send(guest, 'agent-get', { did: didKey(player) })).status, 400);

  const replacements = PRESETS.slice(1, 3).map(({ strategy }) => ({ revision: 1, strategy }));
  const writes = await Promise.all(replacements.map((data) => send(player, 'agent-save', data)));
  assert.deepEqual(writes.map((r) => r.status).sort(), [200, 409]);
  const final = writes.find((r) => r.status === 200).body;
  assert.equal(final.profile.revision, 2);
  assert.deepEqual(await send(player, 'agent-save', first, nonce), saved);
  assert.equal((await send(player, 'agent-save', replacements[0], nonce)).status, 409);
  assert.deepEqual((await send(player, 'agent-get', {})).body, final);
  const publicView = await (await fetch(url)).json();
  assert.equal(Object.hasOwn(publicView, 'profile'), false);
  assert.equal(JSON.stringify(publicView).includes('felt-strategy/v1'), false);
});
