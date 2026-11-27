// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createCircuit } from '../src/circuit.mjs';
import { Store } from '../src/store.mjs';
import { createEvent, start, register, draftHand, settle } from '../src/tournament.mjs';
import { dealHand, actHand, legalHand } from '../src/holdem.mjs';

function call(circuit, path, did, body, chain) {
  return circuit.route({ method: body ? 'POST' : 'GET' }, path, {
    authorize: () => did,
    jsonBody: async () => body,
    chain,
  });
}

test('PR bot games work with a disconnected RPC and ranked pool entry still requires finality', async () => {
  const db = new Store(':memory:');
  try {
    const circuit = createCircuit({ db, clock: () => 1000 });
    const game = await call(
      circuit,
      '/api/pools/open/bots',
      'cedar',
      { name: 'Cedar', size: 6, bot: 'mixed' },
      null,
    );
    assert.equal(game.anchored, false);
    assert.equal(game.seats.filter((p) => p.bot).length, 5);
    await assert.rejects(call(circuit, '/api/pools/open/ladder', 'juniper', { name: 'Juniper' }, null), {
      status: 503,
    });
  } finally {
    db.close();
  }
});

test('PR ladder reloads a waiting seat and consumes both queue entries atomically on match', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'felt-queue-'));
  const file = join(dir, 'state.sqlite');
  let db = new Store(file),
    clock = 1000;
  try {
    let circuit = createCircuit({ db, clock: () => clock });
    await call(circuit, '/api/pools/open/ladder', 'cedar', { name: 'Cedar' }, {});
    db.close();
    db = new Store(file);
    circuit = createCircuit({ db, clock: () => clock });
    assert.equal((await call(circuit, '/api/me', 'cedar')).queue.length, 1);
    clock++;
    await call(circuit, '/api/pools/open/ladder', 'juniper', { name: 'Juniper' }, {});
    assert.equal((await call(circuit, '/api/me', 'cedar')).events.length, 1);
    db.close();
    db = new Store(file);
    circuit = createCircuit({ db, clock: () => clock });
    assert.equal((await call(circuit, '/api/me', 'juniper')).queue.length, 0);
    assert.equal((await call(circuit, '/api/me', 'juniper')).events.length, 1);
  } finally {
    db.close();
    rmSync(dir, { recursive: true });
  }
});

test('a four-way club showdown preserves the points pool when tied places divide it unevenly', () => {
  const event = createEvent({
    pool: 'open',
    kind: 'sitngo',
    format: 'regular',
    size: 4,
    anchored: false,
    now: 0,
  });
  for (let i = 0; i < 4; i++) register(event, { did: `s${i}`, name: `Seat ${i}` }, 0);
  start(event, 0, () => 0.25);
  for (let attempt = 0; attempt < 20; attempt++) {
    const h = dealHand(draftHand(event, null), null, 1);
    event.hand = h;
    while (!h.result) {
      const options = legalHand(h);
      assert.ok(
        actHand(h, options.wager?.move ?? (options.check ? 'check' : 'call'), options.wager?.max ?? null, 5),
      );
    }
    if (h.result.net.filter((x) => x > 0).length !== 1) continue;
    settle(event, 10);
    assert.equal(event.status, 'complete');
    assert.deepEqual(event.places.map((p)=>p.points),[26,14/3,14/3,14/3]);
    return;
  }
  assert.fail('No decisive hand');
});
