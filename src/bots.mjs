// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
// House bots decide from the same seat view an agent receives: their own hole cards and public table state.
import { compare, rankFive } from './poker.mjs';

const values = '23456789TJQKA';
const value = (card) => values.indexOf(card[0]) + 2;

// Chen formula, scaled to 0..1.
export function preflopStrength([a, b]) {
  const [high, low] = [a, b].sort((x, y) => value(y) - value(x));
  const top = value(high);
  let score = { 14: 10, 13: 8, 12: 7, 11: 6 }[top] ?? top / 2;
  if (value(high) === value(low)) score = Math.max(5, score * 2);
  else {
    if (high[1] === low[1]) score += 2;
    const gap = top - value(low) - 1;
    score -= [0, 1, 2, 4][gap] ?? 5;
    if (gap <= 1 && top < 12) score += 1;
  }
  return Math.min(1, Math.max(0, Math.ceil(score) / 20));
}

function best(cards) {
  if (cards.length < 5) {
    const counts = [...new Set(cards.map(value))].map((v) => cards.filter((card) => value(card) === v).length).sort((x, y) => y - x);
    return [counts[0] === 4 ? 7 : counts[0] === 3 ? 3 : counts[0] === 2 ? (counts[1] === 2 ? 2 : 1) : 0];
  }
  let top = null;
  const pick = (start, chosen) => {
    if (chosen.length === 5) {
      const score = rankFive(chosen);
      if (!top || compare(score, top) > 0) top = score;
      return;
    }
    for (let i = start; i < cards.length; i++) pick(i + 1, [...chosen, cards[i]]);
  };
  pick(0, []);
  return top;
}

export function postflopStrength(hole, board) {
  const [rank] = best([...hole, ...board]);
  const [boardRank] = best(board);
  const improved = rank > boardRank;
  const topBoard = Math.max(...board.map(value));
  if (improved && rank >= 4) return 0.92;
  if (improved && rank === 3) return 0.85;
  if (improved && rank === 2) return 0.72;
  if (improved && rank === 1) {
    const pair = hole.find((card) => board.some((other) => value(other) === value(card))) ?? (value(hole[0]) === value(hole[1]) ? hole[0] : null);
    return pair && value(pair) >= topBoard ? 0.62 : 0.42;
  }
  const suits = [...hole, ...board].map((card) => card[1]);
  const draw = board.length < 5 && hole.some((card) => suits.filter((suit) => suit === card[1]).length >= 4);
  if (draw) return 0.36;
  return 0.08 + Math.max(...hole.map(value)) / 140;
}

export function botMove(policy, view, seat, random = Math.random) {
  const { legal, hole, board, pot, bets, stacks, blinds } = view;
  const level = Math.max(...bets);
  const owed = legal.call ?? 0;
  const odds = owed / (pot + owed || 1);
  const stack = stacks[seat];
  const preflop = view.street === 'preflop';
  const strength = preflop ? preflopStrength(hole) : postflopStrength(hole, board);
  const roll = random();
  const size = (fraction) => legal.wager && {
    move: legal.wager.move,
    amount: Math.min(legal.wager.max, Math.max(legal.wager.min, Math.round(level + fraction * (pot + owed)))),
  };
  const passive = () => legal.check ? { move: 'check' } : { move: 'fold' };
  const call = () => legal.call ? { move: 'call' } : { move: 'check' };

  if (policy === 'station') {
    if (strength >= 0.85 && legal.wager && roll < 0.5) return size(0.5);
    if (legal.check) return roll < 0.1 && legal.wager ? size(0.33) : { move: 'check' };
    return owed <= stack * 0.6 || strength >= 0.4 ? call() : passive();
  }

  if (policy === 'rock') {
    if (preflop) {
      if (strength >= 0.55 && legal.wager) return size(1);
      if (strength >= 0.45 && owed <= stack * 0.12) return call();
      return passive();
    }
    if (strength >= 0.6 && legal.wager) return size(0.66);
    if (owed && strength >= odds + 0.15) return call();
    return passive();
  }

  // shark
  const shortStack = stack / blinds[1];
  if (preflop && shortStack <= 12) {
    const threshold = shortStack <= 6 ? 0.3 : 0.4;
    if (strength >= threshold && legal.wager) return { move: legal.wager.move, amount: legal.wager.max };
    if (strength >= threshold) return call();
    return passive();
  }
  if (preflop) {
    const opened = level > blinds[1];
    if (strength >= 0.6 && legal.wager) return size(opened ? 1.2 : 0.9);
    if (!opened && strength >= 0.4 && legal.wager && roll < 0.8) return size(0.9);
    if (strength >= 0.45 && owed <= stack * 0.15) return call();
    if (legal.check) return { move: 'check' };
    return passive();
  }
  if (strength >= 0.85 && legal.wager) return size(roll < 0.5 ? 0.75 : 1);
  if (strength >= 0.6 && legal.wager && level === 0) return size(0.7);
  if (strength >= 0.6 && owed) return call();
  if (strength >= 0.36 && strength < 0.4 && legal.wager && roll < 0.4) return size(0.6);
  if (legal.check && legal.wager && roll < 0.18) return size(0.5);
  if (owed && strength >= odds + 0.05) return call();
  return passive();
}
