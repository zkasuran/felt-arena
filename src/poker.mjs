// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';

export const STACK = 1000;
export const BLIND = 20;
export const TURN_MS = 45_000;
const ranks = '23456789TJQKA';
const streets = ['preflop', 'flop', 'turn', 'river'];
const boardLengths = [0, 3, 4, 5];
export const sha256 = (text) => createHash('sha256').update(text).digest('hex');

export function prepare(players, button, targetHeight) {
  const draft = { id: randomUUID(), players, button, targetHeight, seed: randomBytes(32).toString('hex') };
  return { ...draft, commitment: commitment(draft) };
}

function commitment({ id, players, button, targetHeight, seed }) {
  return sha256(JSON.stringify(['felt/deal/v1', id, players, button, targetHeight, seed]));
}

export function shuffle({ id, seed }, checkpoint) {
  const deck = [...'shdc'].flatMap((suit) => [...ranks].map((rank) => rank + suit));
  let counter = 0;
  for (let i = deck.length - 1; i > 0; i--) {
    const limit = Math.floor(2 ** 32 / (i + 1)) * (i + 1);
    let number;
    do {
      number = createHmac('sha256', Buffer.from(seed, 'hex'))
        .update(JSON.stringify(['felt/shuffle/v1', id, checkpoint?.hash ?? 'practice', counter++]))
        .digest().readUInt32BE();
    } while (number >= limit);
    const j = number % (i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

export function compare(left, right) {
  for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return left[i] - right[i];
  return 0;
}

export function rankFive(cards) {
  const values = cards.map((card) => ranks.indexOf(card[0]) + 2).sort((a, b) => b - a);
  const counts = new Map(values.map((value) => [value, 0]));
  for (const value of values) counts.set(value, counts.get(value) + 1);
  const groups = [...counts].sort(([a, ac], [b, bc]) => bc - ac || b - a);
  const keys = groups.map(([value]) => value);
  const flush = cards.every((card) => card[1] === cards[0][1]);
  const straight = keys.length === 5 ? (values[0] - values[4] === 4 ? values[0] :
    (values.join() === '14,5,4,3,2' ? 5 : 0)) : 0;
  if (flush && straight) return [8, straight];
  if (groups[0][1] === 4) return [7, ...keys];
  if (groups[0][1] === 3 && groups[1][1] === 2) return [6, ...keys];
  if (flush) return [5, ...values];
  if (straight) return [4, straight];
  if (groups[0][1] === 3) return [3, ...keys];
  if (groups[1][1] === 2) return [2, ...keys];
  if (groups[0][1] === 2) return [1, ...keys];
  return [0, ...values];
}

export function bestHand(cards) {
  let best = [0, 0];
  for (let i = 0; i < cards.length; i++) {
    for (let j = i + 1; j < cards.length; j++) {
      const score = rankFive(cards.filter((_, index) => index !== i && index !== j));
      if (compare(score, best) > 0) best = score;
    }
  }
  return best;
}

export function deal(draft, checkpoint, now) {
  if ((checkpoint?.height ?? null) !== draft.targetHeight) throw new Error('wrong deal block');
  const deck = shuffle(draft, checkpoint);
  const hole = [[deck[0], deck[2]], [deck[1], deck[3]]];
  if (draft.button === 0) hole.reverse();
  const bets = draft.button === 0 ? [BLIND / 2, BLIND] : [BLIND, BLIND / 2];
  return {
    ...draft, checkpoint, startedAt: now, deadline: now + TURN_MS, actor: draft.button,
    street: 0, minRaise: BLIND, acted: [false, false], bets, invested: [...bets],
    hole, board: [deck[5], deck[6], deck[7], deck[9], deck[11]], moves: [], result: null,
  };
}

export function legal(hand) {
  if (hand.result) return null;
  const { actor, bets, invested, minRaise } = hand;
  const other = 1 - actor;
  const call = Math.max(0, bets[other] - bets[actor]);
  const max = Math.min(bets[actor] + STACK - invested[actor], bets[other] + STACK - invested[other]);
  const move = bets[other] === 0 && bets[actor] === 0 ? 'bet' : 'raise';
  return {
    fold: true, check: call === 0, call: call || null,
    wager: max > bets[other]
      ? { move, min: Math.min(bets[other] + minRaise, max), max } : null,
  };
}

function settle(hand, winner, reason) {
  const matched = Math.min(...hand.invested);
  const pot = matched * 2;
  const payout = hand.invested.map((amount, seat) => amount - matched +
    (winner === null ? matched : winner === seat ? pot : 0));
  hand.result = { reason, winner, pot, payout, net: payout.map((amount, i) => amount - hand.invested[i]) };
}

function showdown(hand) {
  hand.street = 3;
  const scores = hand.hole.map((cards) => bestHand([...cards, ...hand.board]));
  const order = compare(...scores);
  settle(hand, order === 0 ? null : order > 0 ? 0 : 1, 'showdown');
  hand.result.ranks = scores.map(([rank]) => ['High card', 'Pair', 'Two pair', 'Three of a kind',
    'Straight', 'Flush', 'Full house', 'Four of a kind', 'Straight flush'][rank]);
}

export function act(hand, move, amount, now, timeout = false) {
  const allowed = legal(hand);
  const { actor, bets, invested } = hand;
  const other = 1 - actor;
  if (!allowed || (timeout ? now < hand.deadline || move !== (allowed.check ? 'check' : 'fold') : now >= hand.deadline)) return false;
  if (move === 'bet' || move === 'raise') {
    const wager = allowed.wager;
    if (wager?.move !== move || !Number.isInteger(amount) || amount < wager.min || amount > wager.max) return false;
    hand.minRaise = Math.max(hand.minRaise, amount - bets[other]);
    invested[actor] += amount - bets[actor];
    bets[actor] = amount;
    hand.acted[other] = false;
  } else {
    if (!['fold', 'check', 'call'].includes(move) || !allowed[move] || amount !== null) return false;
    if (move === 'call') {
      invested[actor] += allowed.call;
      bets[actor] += allowed.call;
    }
  }
  hand.moves.push({ seat: actor, street: streets[hand.street], move, amount, at: now, timeout });
  hand.acted[actor] = true;
  if (move === 'fold') {
    settle(hand, other, timeout ? 'timeout' : 'fold');
    return true;
  }
  hand.actor = other;
  hand.deadline = now + TURN_MS;
  if (bets[0] === bets[1] && (hand.acted.every(Boolean) || invested.includes(STACK))) {
    if (hand.street === 3 || invested.includes(STACK)) {
      showdown(hand);
    } else {
      hand.street++;
      hand.bets = [0, 0];
      hand.acted = [false, false];
      hand.minRaise = BLIND;
      hand.actor = 1 - hand.button;
    }
  }
  return true;
}

export function handView(hand, seat) {
  if (!hand) return null;
  if (!('hole' in hand)) {
    const { id, commitment, targetHeight } = hand;
    return { id, commitment, targetHeight, street: 'committing' };
  }
  const { id, commitment, checkpoint, button, deadline, actor, invested, result, moves } = hand;
  return {
    id, commitment, checkpoint, button, deadline, actor: result ? null : actor,
    turn: moves.length, street: result ? 'complete' : streets[hand.street],
    board: hand.board.slice(0, boardLengths[hand.street]),
    stacks: invested.map((amount, i) => STACK - amount + (result?.payout[i] ?? 0)),
    pot: result?.pot ?? invested[0] + invested[1], result, moves: moves.slice(-12),
    ...(result ? { players: hand.players } : {}),
    ...(seat === actor && !result ? { legal: legal(hand) } : {}),
    ...(seat !== -1 && !result ? { hole: hand.hole[seat] } : {}),
  };
}

export function receiptFor(hand) {
  const { id, players, button, seed, targetHeight, commitment, startedAt, checkpoint, moves, hole, result } = hand;
  const body = { version: 1, id, players, button, seed, targetHeight, commitment, startedAt, checkpoint,
    moves, hole, board: hand.board.slice(0, boardLengths[hand.street]), result };
  return { ...body, digest: sha256(JSON.stringify(body)) };
}

export function verifyReceipt(receipt) {
  if (!receipt || typeof receipt !== 'object') return false;
  const { id, players, button, seed, targetHeight, startedAt, checkpoint, moves } = receipt;
  if (!Array.isArray(moves) || moves.length > 210 || !/^[a-f0-9]{64}$/.test(seed) ||
      (button !== 0 && button !== 1) || !Array.isArray(players) || players.length !== 2 ||
      !Number.isSafeInteger(startedAt) || (checkpoint === null ? targetHeight !== null
        : !Number.isSafeInteger(targetHeight) || targetHeight < 1 || !/^0x[a-f0-9]{64}$/.test(checkpoint?.hash))) return false;
  const draft = { id, players, button, seed, targetHeight };
  const computed = commitment(draft);
  if (computed !== receipt.commitment || (checkpoint?.height ?? null) !== targetHeight) return false;
  const hand = deal({ ...draft, commitment: computed }, checkpoint, startedAt);
  let last = startedAt;
  for (const entry of moves) {
    if (!entry || typeof entry !== 'object') return false;
    const { move, amount, at, timeout } = entry;
    if (!Number.isSafeInteger(at) || at < last || typeof timeout !== 'boolean' || !act(hand, move, amount, at, timeout)) return false;
    last = at;
  }
  const { digest, ...body } = receipt;
  return Boolean(hand.result && sha256(JSON.stringify(body)) === digest && receiptFor(hand).digest === digest);
}
