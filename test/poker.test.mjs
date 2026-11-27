// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, bestHand, deal, handView, legal, prepare, receiptFor, STACK, verifyReceipt } from '../src/poker.mjs';

const players = [{ did: 'first', name: 'First' }, { did: 'second', name: 'Second' }];
const fixture = () => deal(prepare(players, 0, null), null, 1000);

test('heads-up order, big blind option and all four streets', () => {
  const hand = fixture();
  assert.equal(hand.actor, 0);
  assert.deepEqual(legal(hand), { fold: true, check: false, call: 10, wager: { move: 'raise', min: 40, max: 1000 } });
  assert.ok(act(hand, 'call', null, 1100));
  assert.equal(hand.actor, 1);
  assert.equal(hand.street, 0);
  assert.ok(act(hand, 'check', null, 1200));
  assert.equal(hand.actor, 1);
  assert.equal(handView(hand, -1).board.length, 3);
  for (let index = 0; index < 6; index++) assert.ok(act(hand, 'check', null, 1300 + index));
  assert.equal(hand.result.reason, 'showdown');
  assert.equal(hand.result.pot, 40);
  assert.equal(hand.result.net[0] + hand.result.net[1], 0);
  assert.equal(verifyReceipt(receiptFor(hand)), true);
});

test('short bets are refused, a matched shove runs to five cards and conserves chips', () => {
  const hand = fixture();
  assert.equal(act(hand, 'raise', 39, 1100), false);
  assert.equal(act(hand, 'raise', STACK + 1, 1100), false);
  assert.ok(act(hand, 'raise', STACK, 1100));
  assert.equal(legal(hand).wager, null);
  assert.ok(act(hand, 'call', null, 1200));
  assert.equal(hand.result.pot, 2 * STACK);
  assert.equal(handView(hand, -1).board.length, 5);
  assert.equal(hand.result.payout[0] + hand.result.payout[1], 2 * STACK);
  assert.equal(verifyReceipt(receiptFor(hand)), true);
});

test('fold returns unmatched chips, timeouts cannot act early and receipts detect tampering', () => {
  const hand = fixture();
  const before = handView(hand, -1);
  assert.equal(before.hole, undefined);
  assert.equal(before.seed, undefined);
  assert.equal(before.board.length, 0);
  assert.equal(act(hand, 'fold', null, hand.deadline - 1, true), false);
  assert.equal(act(hand, 'call', null, hand.deadline), false);
  assert.ok(act(hand, 'fold', null, hand.deadline, true));
  assert.deepEqual(hand.result, { reason: 'timeout', winner: 1, pot: 20, payout: [0, 30], net: [-10, 10] });
  const receipt = receiptFor(hand);
  assert.equal(verifyReceipt(receipt), true);
  assert.equal(verifyReceipt({ ...receipt, button: 1 }), false);
  assert.equal(verifyReceipt({ ...receipt, hole: [...receipt.hole].reverse() }), false);
});

test('comparison sees the wheel, suits do not break ties and two trips make a full house', () => {
  assert.deepEqual(bestHand(['As', '2s', '3s', '4s', '5s', 'Kh', 'Kd']), [8, 5]);
  assert.deepEqual(bestHand(['Ah', '2h', '3h', '4h', '5h', 'Ks', 'Kd']), [8, 5]);
  assert.deepEqual(bestHand(['As', 'Ah', 'Ad', 'Ks', 'Kh', 'Kd', '4s']), [6, 14, 13]);
  assert.deepEqual(bestHand(['As', 'Ks', 'Qs', 'Js', '9s', 'Ah', '9h']), [5, 14, 13, 12, 11, 9]);
});
