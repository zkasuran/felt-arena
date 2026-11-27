// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { initial, join, changeEvent, lobbyView } from '../src/public-circuit.mjs';
import { tableMonitor, tableSurface } from '../public/room-view.mjs';
import { FORMATS } from '../public/tournament-formats.mjs';

const names = Object.fromEntries(Object.entries(FORMATS).map(([id, f]) => [id, f.name]));

test('the lobby monitor shows the public board and fold state identically to spectators and players', () => {
  const state = initial();
  const event = join(state, 'seat-A', { format: 'six', name: 'Player A', exhibition: true }, 1000, null);
  const first = event.hand.actor;
  changeEvent(
    state,
    event,
    event.players[first].did,
    'act',
    { hand: event.hand.id, turn: 0, move: 'fold' },
    1100,
  );
  const monitor = lobbyView(state, null).spotlight;
  assert.deepEqual(lobbyView(state, 'seat-A').spotlight, monitor);
  assert.deepEqual(monitor.board, []);
  assert.equal(monitor.folded[first], true);
  for (const key of ['did', 'seed', 'hole', 'legal', 'moves', 'deck'])
    assert.ok(!JSON.stringify(monitor).includes(`"${key}":`));
  const html = tableMonitor(monitor, names);
  assert.match(html, /In play/);
  assert.match(html, /Folded/);
});

test('a final table reports the contested pot rather than returning the uncalled wager as winnings', () => {
  const state = initial();
  const e = join(state, 'first', { format: 'ladder', name: 'First', exhibition: true }, 1000, null);
  changeEvent(
    state,
    e,
    e.players[e.hand.actor].did,
    'act',
    { hand: e.hand.id, turn: 0, move: 'raise', amount: 1000 },
    1100,
  );
  changeEvent(state, e, e.players[e.hand.actor].did, 'act', { hand: e.hand.id, turn: 1, move: 'fold' }, 1200);
  const monitor = lobbyView(state, null).spotlight;
  assert.equal(monitor.pot, 80);
  assert.equal(e.history[0].result.pots[0].amount, 80);
  assert.match(tableMonitor(monitor, names), /Final pot <b>80/);
});

test('unused seats, names and an empty monitor remain truthful and safe to render', () => {
  assert.equal(lobbyView(initial(), null).spotlight, null);
  const empty = tableMonitor(null, names);
  assert.match(empty, /Format preview/);
  assert.doesNotMatch(empty, /In play|Exhibition|Ranked/);
  for (let size = 2; size <= 6; size++) {
    const table = tableSurface({ size, players: [{ name: 'A & B' }], hand: null });
    assert.equal((table.match(/class="seat s/g) ?? []).length, size);
    assert.match(table, /A &amp; B/);
    assert.match(table, /Waiting for the deal/);
  }
});
