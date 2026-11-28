// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import { decide, validateStrategy } from '../public/strategy.mjs';
import { move, newHand, projectHand } from './tournament-hand.mjs';
import { RoomError } from './public-circuit.mjs';

// Walk the recorded line. A different decision would change later turns, so this is a
// comparison at observed positions, never a simulation of an alternate result or profit.
export function reviewStrategy(receipt, seat, input) {
  if (!Number.isInteger(seat) || !receipt.start[seat]) throw new RoomError(400, 'Select a seat dealt into this hand.');
  let strategy;
  try { strategy = validateStrategy(input); } catch { throw new RoomError(400, 'Invalid comparison strategy.'); }
  const { id, start, button, big, anchor, started, seed } = receipt;
  const hand = newHand(start, button, big, anchor, started, { id, seed });
  let matches = 0;
  const decisions = [];
  for (const [index, recorded] of receipt.moves.entries()) {
    if (recorded.seat !== hand.actor) throw new RoomError(409, 'This hand cannot be reconstructed.');
    if (hand.actor === seat) {
      const view = projectHand(hand, seat);
      const choice = decide(strategy, view);
      const matched = choice.move === recorded.action && choice.amount === recorded.amount;
      if (matched) matches++;
      decisions.push({ step: index + 1, street: view.street, pot: view.pot,
        actual: { move: recorded.action, amount: recorded.amount }, choice, matched });
    }
    if (!move(hand, recorded.action, recorded.amount, recorded.at, recorded.timedOut)) {
      throw new RoomError(409, 'This hand cannot be reconstructed.');
    }
  }
  if (!hand.result) throw new RoomError(409, 'Only completed hands can be compared.');
  return { seat, name: strategy.name, matches, decisions };
}
