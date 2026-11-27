// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { advanceEvent, changeEvent, eventView, initial, join } from '../src/public-circuit.mjs';
import { circuitRequest, envelope } from '../src/circuit-api.mjs';
import { didKey, signText } from '../src/identity.mjs';
import { newHand, move, options, payout, projectHand, verifyTournamentHand } from '../src/tournament-hand.mjs';
import { FLOP_GENESIS } from '../src/flop.mjs';

test('six independently signed seats can register, reconnect and settle placement points', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { sqliteStorage } = await import('../src/circuit-storage.mjs');
  const db = new DatabaseSync(':memory:');
  const storage = sqliteStorage(db);
  const keys = Array.from({ length: 6 }, () => generateKeyPairSync('ed25519').privateKey);
  const origin = 'https://six.example';
  let now = 2000;
  const send = async (i, command, data) => {
    const did = didKey(keys[i]);
    const nonce = randomUUID();
    const signature = signText(keys[i], envelope(origin, did, command, now, nonce, data));
    return circuitRequest({ storage, origin, method: 'POST', query: new URLSearchParams(),
      body: { did, nonce, time: now, data, command, signature }, clock: () => now, getAnchor: async () => anchor });
  };
  try {
    let event;
    for (let i = 0; i < keys.length; i++) ({ event } = await send(i,'join',{ format:'six', name:`Agent ${i}` }));
    const id = event.id;
    for (let i = 0; i < 150 && event.status !== 'finished'; i++) {
      if (event.nextDeal) { now = event.nextDeal; ({event} = await send(0,'view',{event:id})); continue; }
      const seat = event.hand.actor;
      const mine = (await send(seat,'view',{event:id})).event;
      assert.equal(mine.hand.hole.length,2);
      assert.equal(mine.you,seat);
      const legal = mine.hand.legal;
      now++;
      ({event} = await send(seat,'act',{event:id,hand:mine.hand.id,turn:mine.hand.turn,
        move:legal.wager?.move ?? (legal.check?'check':'call'),amount:legal.wager?.max ?? null}));
    }
    assert.equal(event.status,'finished');
    const summary = await send(0,'view',{});
    assert.equal(summary.six.length,6);
    assert.equal(summary.six.reduce((n,p)=>n+p.pointUnits,0),31*60);
  } finally { db.close(); }
});

const anchor = { genesis: FLOP_GENESIS, height: 200, hash: '0x' + 'a'.repeat(64) };
const seed = '12'.repeat(32);
const sum = (values) => values.reduce((a, b) => a + b, 0);

test('six hands have two private cards each, unique board, UTG first and small blind first on flop', () => {
  const h = newHand(Array(6).fill(1500), 0, 50, anchor, 1000, { id: 'hand', seed });
  assert.equal(h.actor, 3);
  assert.equal(h.bigSeat, 2);
  assert.equal(new Set([...h.hole.flat(), ...h.board]).size, 17);
  assert.deepEqual(projectHand(h, -1).hole, []);
  assert.deepEqual(projectHand(h, 3).hole, h.hole[3]);
  assert.equal(projectHand(h, 2).legal, null);
  assert.equal(projectHand(h, -1).seed, undefined);
  for (let i = 0; i < 6; i++) assert.ok(move(h, options(h).check ? 'check' : 'call', null, 1100 + i));
  assert.equal(h.street, 1);
  assert.equal(h.actor, 1);
  assert.equal(sum(h.paid), 300);
});

test('a short all-in does not reopen a raise until cumulative action reaches a full raise', () => {
  const h = newHand([1500, 125, 150, 1500, 1500, 1500], 0, 50, anchor, 1000);
  assert.ok(move(h, 'raise', 100, 1010));
  assert.ok(move(h, 'call', null, 1011));
  assert.ok(move(h, 'call', null, 1012));
  assert.ok(move(h, 'call', null, 1013));
  assert.ok(move(h, 'raise', 125, 1014));
  const short = structuredClone(h);
  assert.ok(move(short, 'call', null, 1015));
  assert.equal(options(short).wager, null);
  assert.ok(move(h, 'raise', 150, 1015));
  assert.equal(options(h).wager.min, 200);
});

test('main pot, side pot, uncalled excess and folded chips settle independently', () => {
  const h = newHand([100, 200, 300, 50, 0, 0], 0, 20, null, 100);
  h.hole = [['As', 'Ah'], ['Ks', 'Kh'], ['Qs', 'Qh'], ['Js', 'Jh'], [], []];
  h.board = ['2s', '3h', '7c', '8d', '9s'];
  h.paid = [100, 200, 300, 50, 0, 0];
  h.folded = [false, false, false, true, true, true];
  const result = payout(h);
  assert.deepEqual(result.awards, [350, 200, 100, 0, 0, 0]);
  assert.equal(sum(result.stacks), 650);
  h.start = [55, 55, 55, 0, 0, 0];
  h.paid = [55, 55, 55, 0, 0, 0];
  h.folded = [false, false, true, true, true, true];
  h.board = ['Ts', 'Js', 'Qs', 'Ks', 'As'];
  h.hole = [['2h', '3d'], ['4h', '5d'], ['6h', '7d'], [], [], []];
  assert.deepEqual(payout(h).awards, [82, 83, 0, 0, 0, 0]);
});

for (const format of ['ladder', 'six'])
  test(`${format} runs from registration to a rated champion`, () => {
    const state = initial(),
      seats = format === 'ladder' ? 2 : 6;
    let e,
      now = 10000;
    for (let i = 0; i < seats; i++) e = join(state, `seat${i}`, { format, name: `Seat ${i}` }, now, anchor);
    assert.equal(e.status, 'playing');
    assert.equal(e.players.length, seats);
    for (let i = 0; i < 400 && e.status !== 'finished'; i++) {
      const h = e.hand;
      if (h.result) {
        now = e.nextDeal;
        advanceEvent(state, e, now);
        continue;
      }
      const legal = options(h);
      const choice = legal.wager
        ? { move: legal.wager.move, amount: legal.wager.max }
        : { move: legal.check ? 'check' : 'call' };
      changeEvent(
        state,
        e,
        e.players[h.actor].did,
        'act',
        { hand: h.id, turn: h.moves.length, ...choice },
        ++now,
      );
    }
    assert.equal(e.status, 'finished');
    for (const receipt of e.history) {
      assert.ok(verifyTournamentHand(receipt));
      assert.equal(verifyTournamentHand({ ...receipt, seed: '00'.repeat(32) }), false);
    }
    assert.equal(e.players.filter((p) => p.place === 1).length, 1);
    assert.equal(sum(e.players.map((p) => p.stack)), seats * (format === 'six' ? 1500 : 1000));
    const scores = Object.values(state.ranks);
    if (format === 'ladder') assert.deepEqual(scores.map((p) => p.elo).sort(), [1184, 1216]);
    else assert.equal(sum(scores.map((p) => p.pointUnits)), 31 * 60);
    assert.equal(eventView(e, 'observer').you, -1);
    const before = JSON.stringify(scores);
    advanceEvent(state, e, now + 1000000);
    assert.equal(JSON.stringify(scores), before);
  });

test('independent serverless requests retry CAS, authenticate private cards and reject stale moves', async () => {
  let stored = initial(),
    version = 0,
    now = 10000;
  const storage = {
    read: async () => ({ state: structuredClone(stored), version }),
    write: async (expected, data) => {
      if (expected !== version) return false;
      stored = structuredClone(data);
      version++;
      return true;
    },
  };
  const origin = 'https://felt.example';
  function envelopeFor(key, command, data) {
    const did = didKey(key),
      nonce = randomUUID();
    return {
      did,
      command,
      data,
      time: now,
      nonce,
      signature: signText(key, envelope(origin, did, command, now, nonce, data)),
    };
  }
  const send = (body) =>
    circuitRequest({
      storage,
      origin,
      body,
      method: 'POST',
      query: new URLSearchParams(),
      clock: () => now,
      getAnchor: async () => anchor,
    });
  const keys = Array.from({ length: 2 }, () => generateKeyPairSync('ed25519').privateKey);
  const entries = keys.map((key, i) => envelopeFor(key, 'join', { format: 'ladder', name: `Seat ${i}` }));
  const [a, b] = await Promise.all(entries.map(send));
  assert.equal(a.event.id, b.event.id);
  const event = b.event.id;
  const replay = await send(entries[0]);
  assert.equal(replay.replay, true);
  assert.equal(replay.event.players.length, 2);
  const who = replay.event.hand.actor === replay.event.you ? 0 : 1;
  const cmd = envelopeFor(keys[who], 'act', { event, turn: 0, hand: replay.event.hand.id, move: 'fold' });
  await assert.rejects(send({ ...cmd, data: { ...cmd.data, move: 'call' } }), /signature/);
  const first = await send(cmd);
  assert.equal(first.event.history.length, 1);
  const second = await send(cmd);
  assert.equal(second.replay, true);
  assert.equal(second.event.history.length, 1);
  now += 70_000;
  await assert.rejects(send(cmd), /signature/);
});
