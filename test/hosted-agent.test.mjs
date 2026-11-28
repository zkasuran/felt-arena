// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { PRESETS } from '../public/strategy-presets.mjs';
import { decide, parseStrategy, validateStrategy } from '../public/strategy.mjs';
import { circuitRequest, envelope } from '../src/circuit-api.mjs';
import { sqliteStorage } from '../src/circuit-storage.mjs';
import { didKey, signText } from '../src/identity.mjs';
import { newHand, projectHand, move, verifyTournamentHand } from '../src/tournament-hand.mjs';

test('portable policies are bounded and every decision is accepted by the dealer', () => {
  for (const { strategy } of PRESETS) {
    assert.deepEqual(parseStrategy(JSON.stringify(strategy)), strategy);
    for (const size of [2, 6]) {
      const h = newHand(Array(size).fill(1000), 0, 40, null, 1000, { id: 'policy-test', seed: '5a'.repeat(32) });
      assert.equal(decide(strategy, projectHand(h, -1)), null);
      for (let turn = 0; !h.result; turn++) {
        assert.ok(turn < 200);
        const d = decide(strategy, projectHand(h, h.actor));
        assert.ok(move(h, d.move, d.amount, 1100 + turn));
      }
    }
  }
  assert.throws(() => parseStrategy(' '.repeat(8193)), /8192/);
  assert.throws(() => validateStrategy({ ...PRESETS[0].strategy, script: 'foreign code' }));
  assert.throws(() => validateStrategy({ ...PRESETS[0].strategy, rules: Array(17).fill(PRESETS[0].strategy.rules[0]) }));
});

test('takeover clears a due hosted move and comparison can replay the finished decision', async () => {
  using db = new DatabaseSync(':memory:');
  const storage = sqliteStorage(db);
  const origin = 'https://arena.example';
  let time = 10000;
  const owner = generateKeyPairSync('ed25519').privateKey;
  const other = generateKeyPairSync('ed25519').privateKey;
  const strategy = PRESETS.find(({ id }) => id === 'river-watch').strategy;
  function request(key, command, data, nonce = randomUUID()) {
    const did = didKey(key);
    const signature = signText(key, envelope(origin, did, command, time, nonce, data));
    return circuitRequest({ storage, origin, method: 'POST', query: new URLSearchParams(),
      body: { did, command, data, nonce, time, signature }, clock: () => time });
  }
  const { event: joined } = await request(owner, 'join', { format: 'ladder', name: 'Test seat', exhibition: true, strategy });
  const id = joined.id;
  assert.equal(joined.agent.enabled, true);
  assert.equal(joined.hand.turn, 0);
  await assert.rejects(request(other, 'control', { event: id, strategy: null }), { status: 403 });
  time += 700;
  const paused = (await request(owner, 'control', { event: id, strategy: null })).event;
  assert.equal(paused.agent.enabled, false);
  assert.equal(paused.hand.turn, 0);
  const first = (await request(owner, 'act', { event: id, hand: paused.hand.id, turn: 0, move: 'fold' })).event;
  const guest = (await request(other, 'view', { event: id })).event;
  assert.deepEqual(guest.hand.hole, []);
  assert.equal(Object.hasOwn(guest, 'agent'), false);
  const completed = await request(other, 'view', { event: id, receipt: first.history[0].id });
  assert.ok(verifyTournamentHand(completed.receipt));
  assert.ok(completed.players.every((p) => !Object.hasOwn(p, 'strategy')));
  const { review } = await request(owner, 'compare', { event: id, receipt: completed.receipt.id, seat: first.you, strategy });
  assert.equal(review.matches, 0);
  assert.deepEqual(review.decisions.map(({ actual, choice }) => [actual.move, choice.move]), [['fold', 'call']]);
  await request(owner, 'control', { event: id, strategy });
  time += 10_000;
  const next = (await request(owner, 'view', { event: id })).event;
  assert.ok(next.agent.last?.reason);
});
