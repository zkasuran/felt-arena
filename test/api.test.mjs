// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { didKey, signText } from '../src/identity.mjs';
import { FLOP_GENESIS } from '../src/flop.mjs';
import { verifyReceipt } from '../src/poker.mjs';
import { createArena } from '../src/server.mjs';

const identity = () => generateKeyPairSync('ed25519').privateKey;
const blockHash = (height) => '0x' + height.toString(16).padStart(64, '0');

test('private seat, single-use sign-in, ranked deal, replay and persistence', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'felt-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let now = Date.now();
  let height = 100;
  const chainReader = async (target) => ({ genesis: FLOP_GENESIS, height, hash: blockHash(height), checkedAt: now,
    deal: target && target <= height ? { genesis: FLOP_GENESIS, height: target, hash: blockHash(target) } : undefined });
  const path = join(directory, 'arena.sqlite');
  async function start() {
    const server = createArena({ path, clock: () => now, chainReader, tickMs: 10 });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => { if (server.listening) server.close(); });
    const base = `http://127.0.0.1:${server.address().port}`;
    return { server, base };
  }
  let { server, base } = await start();
  async function request(pathname, payload, token) {
    const response = await fetch(base + pathname, { method: payload ? 'POST' : 'GET',
      headers: { ...(payload ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: payload ? JSON.stringify(payload) : undefined });
    return { status: response.status, data: await response.json() };
  }
  async function waitFor(read, predicate) {
    for (let attempt = 0; attempt < 100; attempt++) {
      const { data } = await read();
      if (predicate(data)) return data;
      await delay(10);
    }
    assert.fail('Expected state did not arrive');
  }
  async function enroll(key) {
    const { data: challenge } = await request('/api/auth/challenge', { did: didKey(key) });
    const body = { id: challenge.id, signature: signText(key, challenge.message) };
    assert.equal((await request('/api/auth/answer', { ...body, signature: signText(identity(), challenge.message) })).status, 401);
    const { data } = await request('/api/auth/answer', body);
    assert.equal((await request('/api/auth/answer', body)).status, 401);
    return data.token;
  }
  const key = identity();
  let a = await enroll(key);
  const b = await enroll(identity());
  const table = '/api/tables/testnet';
  assert.equal((await request(table + '/seat')).status, 401);
  await waitFor(() => request('/api/lobby'), (lobby) => lobby.chain?.height === 100);
  assert.equal((await request(table + '/join', { name: 'Cedar' }, a)).status, 200);
  assert.equal((await request(table + '/join', { name: 'Juniper' }, b)).status, 200);
  assert.equal((await request(table + '/ready', { ready: true }, a)).status, 200);
  assert.equal((await request(table + '/ready', { ready: true }, b)).status, 200);
  const committed = await waitFor(() => request(table), (state) => state.hand?.street === 'committing');
  assert.equal(committed.hand.targetHeight, 100);
  assert.equal(committed.hand.seed, undefined);
  assert.equal(committed.hand.hole, undefined);
  height = 109;
  now += 4500;
  const dealt = await waitFor(() => request(table), (state) => state.hand?.street === 'preflop');
  assert.equal(dealt.hand.commitment, committed.hand.commitment);
  assert.equal(dealt.hand.checkpoint.hash, blockHash(100));
  assert.equal(dealt.hand.hole, undefined);
  assert.equal(dealt.hand.legal, undefined);
  const rejoined = await enroll(key);
  assert.equal((await request(table + '/seat', null, a)).status, 401);
  a = rejoined;
  const allIn = { hand: dealt.hand.id, turn: 0, move: 'raise', amount: 1000 };
  assert.equal((await request(table + '/seat', null, a)).data.hand.hole.length, 2);
  assert.equal((await request(table + '/act', allIn, b)).status, 409);
  assert.equal((await request(table + '/act', { ...allIn, amount: 1010 }, a)).status, 422);
  assert.equal((await request(table + '/act', allIn, a)).status, 200);
  const call = { hand: dealt.hand.id, turn: 1, move: 'call' };
  const concurrent = await Promise.all([request(table + '/act', call, b), request(table + '/act', call, b)]);
  assert.deepEqual(concurrent.map(({ status }) => status).sort(), [200, 409]);
  const { data: receipt } = await request(`/api/receipts/${dealt.hand.id}`);
  assert.ok(verifyReceipt(receipt));
  assert.equal(receipt.result.pot, 2000);
  const { data: leaderboard } = await request('/api/leaderboard');
  assert.equal(leaderboard.ranks.length, 2);
  assert.equal(leaderboard.ranks[0].hands, 1);
  const stopped = once(server, 'close');
  server.close();
  await stopped;
  ({ server, base } = await start());
  assert.deepEqual((await request(`/api/receipts/${dealt.hand.id}`)).data, receipt);
  assert.equal((await request(table + '/seat', null, b)).status, 200);
  const home = await fetch(base);
  assert.match(home.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal((await fetch(base + '/missing')).status, 404);
});

test('Testnet rooms refuse to ready without matching network RPC, practice does not', async (t) => {
  const server = createArena({ tickMs: 10, chainReader: async () => ({ genesis: blockHash(3) }) });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (path, body, token) => fetch(base + path, { method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body) });
  const key = identity();
  const challenge = await (await post('/api/auth/challenge', { did: didKey(key) })).json();
  const { token } = await (await post('/api/auth/answer', { id: challenge.id, signature: signText(key, challenge.message) })).json();
  assert.equal((await post('/api/tables/testnet/join', { name: 'Cedar' }, token)).status, 200);
  assert.equal((await post('/api/tables/testnet/ready', { ready: true }, token)).status, 503);
  assert.equal((await post('/api/tables/practice/join', { name: 'Cedar' }, token)).status, 200);
  assert.equal((await post('/api/tables/practice/ready', { ready: true }, token)).status, 200);
});
