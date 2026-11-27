// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { Wallet } from 'ethers';
import {
  cryptoWaitReady,
  encodeAddress,
  sr25519PairFromSeed,
  sr25519Sign,
  ed25519PairFromSeed,
  ed25519Sign,
} from '@polkadot/util-crypto';
import { authenticate, envelope } from '../src/circuit-api.mjs';
import { sqliteStorage } from '../src/circuit-storage.mjs';
import { clubMessage } from '../src/club-http.mjs';
import { didKey, signText } from '../src/identity.mjs';
import { loginRequest } from '../src/login.mjs';
import { emptyAccounts, lifetime, sessionForRequest } from '../src/web-session.mjs';

function browser(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const storage = sqliteStorage(db, 2, emptyAccounts);
  const device = generateKeyPairSync('ed25519').privateKey;
  const origin = 'https://arena.example';
  const jar = new Map();
  let now = Date.now();
  const headers = () => ({ origin, cookie: [...jar].map(([name, value]) => `${name}=${value}`).join('; ') });
  const send = async (body, customHeaders = headers()) => {
    const output = await loginRequest({
      storage,
      headers: customHeaders,
      origin,
      method: body ? 'POST' : 'GET',
      body,
      clock: () => now,
    });
    for (const set of output.cookies ?? []) {
      assert.match(set, /HttpOnly; SameSite=Strict;/);
      assert.match(set, /; Secure$/);
      const [name, value] = set.split(';')[0].split('=');
      if (value) jar.set(name, value);
      else jar.delete(name);
    }
    return output.value;
  };
  return {
    storage,
    device,
    origin,
    headers,
    send,
    advance: (ms) => {
      now += ms;
    },
    now: () => now,
  };
}

for (const [method, scheme] of [
  ['did', 'Ed25519'],
  ['flop', 'sr25519'],
  ['flop', 'Ed25519'],
  ['ethereum', 'EOA'],
])
  test(`${method} ${scheme} login verifies ownership and authorizes the same seat in the circuit and clubs`, async (t) => {
    const b = browser(t);
    const device = didKey(b.device);
    let account, sign;
    if (method === 'did') {
      const key = generateKeyPairSync('ed25519').privateKey;
      account = didKey(key);
      sign = (text) => signText(key, text);
    } else if (method === 'flop') {
      await cryptoWaitReady();
      const pair = (scheme === 'sr25519' ? sr25519PairFromSeed : ed25519PairFromSeed)(randomBytes(32));
      account = encodeAddress(pair.publicKey, 0);
      sign = (text) =>
        '0x' +
        Buffer.from(
          (scheme === 'sr25519' ? sr25519Sign : ed25519Sign)(Buffer.from(`<Bytes>${text}</Bytes>`), pair),
        ).toString('hex');
    } else {
      const wallet = Wallet.createRandom();
      account = wallet.address;
      sign = (text) => wallet.signMessage(text);
    }
    const challenge = await b.send({ op: 'challenge', method, account, chainId: 1, delegate: device });
    assert.match(challenge.message, /arena\.example wants you to sign in/);
    assert.ok(challenge.message.endsWith(`- ${device}`));
    const proof = { op: 'finish', id: challenge.id, signature: await sign(challenge.message) };
    const prior = b.headers();
    const { session } = await b.send(proof);
    assert.equal(session.delegate, device);
    if (method === 'did') assert.equal(session.did, account);
    else
      assert.match(session.did, new RegExp('^did:pkh:' + (method === 'flop' ? 'polkadot' : 'eip155') + ':'));
    await assert.rejects(b.send(proof, prior), { status: 401 });
    assert.deepEqual((await b.send()).session, session);
    const body = {
      did: session.did,
      login: true,
      time: b.now(),
      nonce: randomUUID(),
      command: 'club',
      data: { path: '/api/me', method: 'GET', input: {} },
    };
    body.signature = signText(
      b.device,
      envelope(b.origin, body.did, body.command, body.time, body.nonce, body.data),
    );
    const active = await sessionForRequest(body, b.storage, b.headers(), b.origin, b.now());
    assert.equal(authenticate(body, b.origin, b.now(), active).did, session.did);
    assert.equal(
      clubMessage('POST', new URLSearchParams(), body, b.origin, b.now(), active).did,
      session.did,
    );
    assert.throws(() => authenticate({ ...body, login: false }, b.origin, b.now()), { status: 401 });
    assert.throws(
      () =>
        authenticate(
          { ...body, signature: signText(generateKeyPairSync('ed25519').privateKey, 'unrelated') },
          b.origin,
          b.now(),
          active,
        ),
      { status: 401 },
    );
    const authenticatedHeaders = b.headers();
    await b.send({ op: 'logout' });
    assert.equal((await b.send()).session, null);
    await assert.rejects(sessionForRequest(body, b.storage, authenticatedHeaders, b.origin, b.now()), {
      status: 401,
    });
  });

test('DID login binds origin and browser intent, rejects expired challenges and serializes concurrent verification', async (t) => {
  const b = browser(t),
    root = generateKeyPairSync('ed25519').privateKey;
  const data = { op: 'challenge', method: 'did', account: didKey(root), delegate: didKey(b.device) };
  await assert.rejects(b.send(data, { origin: 'https://other.example' }), { status: 403 });
  let c = await b.send(data);
  let finish = { op: 'finish', id: c.id, signature: signText(root, c.message) };
  await assert.rejects(b.send(finish, { origin: b.origin }), { status: 401 });
  await assert.rejects(b.send({ ...finish, signature: signText(b.device, c.message) }), { status: 401 });
  b.advance(5 * 60_000 + 1);
  await assert.rejects(b.send(finish), { status: 401 });
  c = await b.send(data);
  finish = { op: 'finish', id: c.id, signature: signText(root, c.message) };
  const headers = b.headers();
  const outcomes = await Promise.allSettled([b.send(finish, headers), b.send(finish, headers)]);
  assert.deepEqual(outcomes.map((o) => o.status).sort(), ['fulfilled', 'rejected']);
  b.advance(lifetime + 1);
  assert.equal((await b.send()).session, null);
});
