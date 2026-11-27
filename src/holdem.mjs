// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
// Two to six seat no-limit Hold'em with per-seat stacks, escalating blinds and side pots.
// The heads-up cash tables keep using poker.mjs and its version 1 receipts.
import { randomBytes, randomUUID } from 'node:crypto';
import { bestHand, compare, sha256, shuffle } from './poker.mjs';

export const MAX_SEATS = 6;
export const AWAY_MS = 2000;
const streets = ['preflop', 'flop', 'turn', 'river'];
const boardLengths = [0, 3, 4, 5];
const rankNames = ['High card', 'Pair', 'Two pair', 'Three of a kind', 'Straight', 'Flush', 'Full house',
  'Four of a kind', 'Straight flush'];
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const autos = [null, 'timeout', 'away'];

const dealt = (hand, seat) => hand.players[seat] !== null;
const left = (hand, seat) => hand.stacks[seat] - hand.invested[seat];
const contending = (hand, seat) => dealt(hand, seat) && !hand.folded[seat];
const live = (hand, seat) => contending(hand, seat) && left(hand, seat) > 0;
const owes = (hand, seat) => live(hand, seat) && (!hand.acted[seat] || hand.bets[seat] < hand.level);
const seats = (hand, test) => hand.players.flatMap((_, seat) => test(hand, seat) ? [seat] : []);

function after(hand, from, test, inclusive = false) {
  const size = hand.players.length;
  for (let step = inclusive ? 0 : 1; step <= size; step++) {
    const seat = (from + step) % size;
    if (test(hand, seat)) return seat;
  }
  return -1;
}

function commitment({ id, context, players, stacks, button, blinds, turnMs, targetHeight, seed }) {
  return sha256(JSON.stringify(['felt/deal/v2', id, context, players, stacks, button, blinds, turnMs, targetHeight, seed]));
}

export function prepareHand({ players, stacks, button, blinds, turnMs, targetHeight = null, context = null }) {
  const draft = { version: 2, id: randomUUID(), context, players, stacks, button, blinds, turnMs, targetHeight,
    seed: randomBytes(32).toString('hex') };
  return { ...draft, commitment: commitment(draft) };
}

function post(hand, seat, amount) {
  const paid = Math.min(amount, hand.stacks[seat]);
  hand.bets[seat] += paid;
  hand.invested[seat] += paid;
}

export function dealHand(draft, checkpoint, now) {
  if ((checkpoint?.height ?? null) !== draft.targetHeight) throw new Error('wrong deal block');
  const size = draft.players.length;
  const hand = {
    ...draft, checkpoint, startedAt: now, street: 0, level: draft.blinds[1], minRaise: draft.blinds[1],
    bets: Array(size).fill(0), invested: Array(size).fill(0), folded: draft.players.map((player) => player === null),
    acted: Array(size).fill(false), reopen: Array(size).fill(true), hole: Array(size).fill(null), board: [],
    moves: [], actor: null, turnAt: now, deadline: now + draft.turnMs, result: null,
  };
  const order = [];
  for (let seat = after(hand, draft.button, dealt); order.length < seats(hand, dealt).length; seat = after(hand, seat, dealt)) {
    order.push(seat);
  }
  const deck = shuffle(draft, checkpoint);
  const count = order.length;
  order.forEach((seat, index) => { hand.hole[seat] = [deck[index], deck[index + count]]; });
  hand.board = [deck[2 * count + 1], deck[2 * count + 2], deck[2 * count + 3], deck[2 * count + 5], deck[2 * count + 7]];
  const small = count === 2 ? draft.button : order[0];
  const big = after(hand, small, dealt);
  post(hand, small, draft.blinds[0]);
  post(hand, big, draft.blinds[1]);
  proceed(hand, count === 2 ? small : after(hand, big, dealt), now);
  return hand;
}

function proceed(hand, start, now) {
  for (;;) {
    const lives = seats(hand, live);
    const done = !lives.some((seat) => owes(hand, seat)) ||
      (lives.length === 1 && hand.bets[lives[0]] >= hand.level);
    if (!done) {
      hand.actor = after(hand, start, owes, true);
      hand.turnAt = now;
      hand.deadline = now + hand.turnMs;
      return;
    }
    if (hand.street === 3 || lives.length <= 1) return award(hand, 'showdown');
    hand.street++;
    hand.bets = hand.bets.map(() => 0);
    hand.acted = hand.acted.map(() => false);
    hand.reopen = hand.reopen.map(() => true);
    hand.level = 0;
    hand.minRaise = hand.blinds[1];
    start = after(hand, hand.button, dealt);
  }
}

export function legalHand(hand) {
  if (hand.result || hand.actor === null) return null;
  const seat = hand.actor;
  const owed = Math.max(0, hand.level - hand.bets[seat]);
  let reach = 0;
  for (const other of seats(hand, contending)) {
    if (other !== seat) reach = Math.max(reach, hand.bets[other] + left(hand, other));
  }
  const max = Math.min(hand.bets[seat] + left(hand, seat), reach);
  return {
    fold: true, check: owed === 0, call: Math.min(owed, left(hand, seat)) || null,
    wager: hand.reopen[seat] && max > hand.level
      ? { move: hand.level === 0 ? 'bet' : 'raise', min: Math.min(hand.level + hand.minRaise, max), max } : null,
  };
}

export function actHand(hand, move, amount, now, auto = null) {
  const allowed = legalHand(hand);
  if (!allowed || !autos.includes(auto) || !Number.isSafeInteger(now) || now < hand.turnAt) return false;
  if (auto === null ? now >= hand.deadline : move !== (allowed.check ? 'check' : 'fold') ||
      now < (auto === 'timeout' ? hand.deadline : hand.turnAt + AWAY_MS)) return false;
  const seat = hand.actor;
  if (move === 'bet' || move === 'raise') {
    const wager = allowed.wager;
    if (wager?.move !== move || !Number.isInteger(amount) || amount < wager.min || amount > wager.max) return false;
    const full = amount - hand.level >= hand.minRaise;
    if (full) hand.minRaise = amount - hand.level;
    hand.invested[seat] += amount - hand.bets[seat];
    hand.bets[seat] = amount;
    hand.level = amount;
    for (const other of seats(hand, dealt)) {
      if (other === seat) continue;
      // A short all-in raise does not reopen betting for seats that already acted.
      hand.reopen[other] = full || (hand.reopen[other] && !hand.acted[other]);
      hand.acted[other] = false;
    }
  } else {
    if (!['fold', 'check', 'call'].includes(move) || !allowed[move] || amount !== null) return false;
    if (move === 'call') {
      hand.invested[seat] += allowed.call;
      hand.bets[seat] += allowed.call;
    }
    if (move === 'fold') hand.folded[seat] = true;
  }
  hand.moves.push({ seat, street: streets[hand.street], move, amount, at: now, auto });
  hand.acted[seat] = true;
  hand.reopen[seat] = false;
  if (seats(hand, contending).length === 1) award(hand, auto ?? 'fold');
  else proceed(hand, after(hand, seat, dealt), now);
  return true;
}

function award(hand, reason) {
  const contenders = seats(hand, contending);
  const showdown = contenders.length > 1;
  if (showdown) hand.street = 3;
  const scores = hand.players.map((_, seat) => showdown && contenders.includes(seat)
    ? bestHand([...hand.hole[seat], ...hand.board]) : null);
  const levels = [...new Set(hand.invested.filter((amount) => amount > 0))].sort((a, b) => a - b);
  const pots = [];
  let previous = 0;
  for (const level of levels) {
    let amount = 0;
    for (const paid of hand.invested) amount += Math.min(paid, level) - Math.min(paid, previous);
    previous = level;
    let eligible = contenders.filter((seat) => hand.invested[seat] >= level);
    const last = pots.at(-1);
    if (!eligible.length) eligible = last?.eligible ?? contenders;
    if (last && last.eligible.join() === eligible.join()) last.amount += amount;
    else pots.push({ amount, eligible });
  }
  const size = hand.players.length;
  const leftOfButton = (seat) => (seat - hand.button - 1 + size) % size;
  const payout = hand.players.map(() => 0);
  for (const pot of pots) {
    let best = null;
    for (const seat of pot.eligible) if (scores[seat] && (!best || compare(scores[seat], best) > 0)) best = scores[seat];
    pot.winners = pot.eligible.filter((seat) => !best || compare(scores[seat], best) === 0)
      .sort((a, b) => leftOfButton(a) - leftOfButton(b));
    const share = Math.floor(pot.amount / pot.winners.length);
    pot.winners.forEach((seat, index) => { payout[seat] += share + (index < pot.amount % pot.winners.length ? 1 : 0); });
  }
  const sorted = [...hand.invested].sort((a, b) => b - a);
  const total = hand.invested.reduce((sum, amount) => sum + amount, 0);
  const contested = pots.filter((pot) => pot.eligible.length > 1);
  const winners = showdown ? [...new Set(contested.flatMap((pot) => pot.winners))] : contenders;
  hand.actor = null;
  hand.result = {
    reason, winners, pot: total - (sorted[0] - (sorted[1] ?? 0)), pots, payout,
    net: payout.map((amount, seat) => amount - hand.invested[seat]),
    ...(showdown ? { ranks: scores.map((score) => score && rankNames[score[0]]) } : {}),
  };
}

export function handState(hand, seat = -1) {
  if (!hand) return null;
  const { id, commitment: committed, targetHeight, players, button, blinds } = hand;
  if (!('hole' in hand)) return { id, version: 2, commitment: committed, targetHeight, players, button, blinds, street: 'committing' };
  const { checkpoint, deadline, actor, invested, result, moves, bets, folded, turnMs } = hand;
  const mine = seat >= 0 && seat < players.length && players[seat] !== null;
  return {
    id, version: 2, commitment: committed, checkpoint, players, button, blinds, turnMs, deadline: result ? null : deadline,
    actor: result ? null : actor, turn: moves.length, street: result ? 'complete' : streets[hand.street],
    board: hand.board.slice(0, boardLengths[hand.street]), bets: result ? bets.map(() => 0) : bets, folded,
    stacks: hand.stacks.map((stack, i) => stack - invested[i] + (result?.payout[i] ?? 0)),
    pot: result?.pot ?? invested.reduce((sum, amount) => sum + amount, 0), result, moves: moves.slice(-12),
    ...(result?.ranks ? { shown: hand.hole.map((cards, i) => result.ranks[i] ? cards : null) } : {}),
    ...(mine && seat === actor && !result ? { legal: legalHand(hand) } : {}),
    ...(mine && !result ? { hole: hand.hole[seat] } : {}),
  };
}

export function handReceipt(hand) {
  const { version, id, context, players, stacks, button, blinds, turnMs, seed, targetHeight, commitment: committed,
    startedAt, checkpoint, moves, hole, result } = hand;
  const body = { version, id, context, players, stacks, button, blinds, turnMs, seed, targetHeight,
    commitment: committed, startedAt, checkpoint, moves, hole, board: hand.board.slice(0, boardLengths[hand.street]), result };
  return { ...body, digest: sha256(JSON.stringify(body)) };
}

const plain = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const count = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;

export function verifyHand(receipt) {
  if (!plain(receipt) || receipt.version !== 2) return false;
  const { id, context, players, stacks, button, blinds, turnMs, seed, targetHeight, startedAt, checkpoint, moves } = receipt;
  if (typeof id !== 'string' || !uuid.test(id) || !(context === null || plain(context)) ||
      !Array.isArray(players) || players.length < 2 || players.length > MAX_SEATS ||
      !players.every((player) => player === null || (plain(player) && typeof player.did === 'string' && typeof player.name === 'string')) ||
      !Array.isArray(stacks) || stacks.length !== players.length ||
      !stacks.every((stack, seat) => players[seat] === null ? stack === 0 : count(stack, 1, 1e12)) ||
      players.filter(Boolean).length < 2 || !Number.isInteger(button) || !players[button] ||
      !Array.isArray(blinds) || blinds.length !== 2 || !count(blinds[0], 1, 1e12) || !count(blinds[1], blinds[0], 1e12) ||
      !count(turnMs, 1000, 600_000) || typeof seed !== 'string' || !/^[a-f0-9]{64}$/.test(seed) ||
      !Number.isSafeInteger(startedAt) || !Array.isArray(moves) || moves.length > 2000 ||
      (checkpoint === null ? targetHeight !== null : !Number.isSafeInteger(targetHeight) || targetHeight < 1 ||
        !plain(checkpoint) || checkpoint.height !== targetHeight || !/^0x[a-f0-9]{64}$/.test(checkpoint.hash))) return false;
  const draft = { version: 2, id, context, players, stacks, button, blinds, turnMs, targetHeight, seed };
  const computed = commitment(draft);
  if (computed !== receipt.commitment) return false;
  const hand = dealHand({ ...draft, commitment: computed }, checkpoint, startedAt);
  for (const entry of moves) {
    if (!plain(entry) || entry.seat !== hand.actor || !actHand(hand, entry.move, entry.amount, entry.at, entry.auto)) return false;
  }
  const { digest, ...body } = receipt;
  return Boolean(hand.result && sha256(JSON.stringify(body)) === digest && handReceipt(hand).digest === digest);
}
