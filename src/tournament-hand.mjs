// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import { randomBytes, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { bestHand, compare, sha256, shuffle } from './poker.mjs';

const streets = ['preflop', 'flop', 'turn', 'river'];
const visible = [0, 3, 4, 5];
const total = (values) => values.reduce((sum, value) => sum + value, 0);
const remaining = (h, i) => h.start[i] - h.paid[i];
const live = (h) => h.start.map((_, i) => i).filter((i) => !h.folded[i]);
export function nextSeat(after, count, accepts) {
  for (let step = 1; step <= count; step++) {
    const index = (after + step + count) % count;
    if (accepts(index)) return index;
  }
  return -1;
}
function pay(h, i, chips) {
  h.paid[i] += chips;
  h.bets[i] += chips;
}
export function newHand(start, button, big, anchor, now, entropy = {}) {
  const id = entropy.id ?? randomUUID();
  const seed = entropy.seed ?? randomBytes(32).toString('hex');
  const n = start.length;
  const order = Array.from({ length: n }, (_, i) => (button + i + 1) % n).filter((i) => start[i] > 0);
  const deck = shuffle({ id, seed }, anchor);
  const hole = start.map(() => []);
  for (let pass = 0; pass < 2; pass++) for (const i of order) hole[i].push(deck.shift());
  const [, flop1, flop2, flop3, , turn, , river] = deck;
  const smallSeat = order.length === 2 ? button : order[0];
  const bigSeat = nextSeat(smallSeat, n, (i) => start[i] > 0);
  const h = {
    id,
    seed,
    commitment: sha256(JSON.stringify([id, seed, anchor?.hash ?? null, start, button, big])),
    start: [...start],
    button,
    big,
    bigSeat,
    anchor,
    hole,
    board: [flop1, flop2, flop3, turn, river],
    paid: start.map(() => 0),
    bets: start.map(() => 0),
    folded: start.map((x) => x === 0),
    actedAt: start.map(() => null),
    street: 0,
    price: big,
    increment: big,
    started: now,
    deadline: now + 45_000,
    actor: -1,
    moves: [],
    result: null,
  };
  pay(h, smallSeat, Math.min(Math.floor(big / 2), start[smallSeat]));
  pay(h, bigSeat, Math.min(big, start[bigSeat]));
  advance(h, bigSeat);
  return h;
}

export function options(h) {
  if (!h || h.result) return null;
  const i = h.actor;
  const toCall = Math.max(0, h.price - h.bets[i]);
  const balance = remaining(h, i);
  const max = h.bets[i] + balance;
  const reopened = h.actedAt[i] === null || h.price - h.actedAt[i] >= h.increment;
  const mayRaise = reopened && max > h.price && live(h).some((j) => j !== i && remaining(h, j) > 0);
  return {
    fold: true,
    check: !toCall,
    call: Math.min(balance, toCall) || null,
    wager: mayRaise
      ? { move: h.price ? 'raise' : 'bet', min: Math.min(max, h.price + h.increment), max }
      : null,
  };
}

// Split each contribution tier separately. Folded chips fund the pot but cannot win it.
export function payout(h) {
  const players = live(h);
  const scores =
    players.length > 1
      ? h.hole.map((cards, i) => (h.folded[i] ? null : bestHand([...cards, ...h.board])))
      : [];
  const awards = h.start.map(() => 0);
  const pots = [];
  let floor = 0;
  for (const cap of [...new Set(h.paid)].filter(Boolean).sort((a, b) => a - b)) {
    const contributors = h.paid.map((_, i) => i).filter((i) => h.paid[i] >= cap);
    const amount = (cap - floor) * contributors.length;
    floor = cap;
    if (contributors.length === 1) {
      awards[contributors[0]] += amount;
      continue;
    }
    const eligible = players.length === 1 ? players : contributors.filter((i) => !h.folded[i]);
    const best = eligible.reduce((a, b) => (scores.length && compare(scores[b], scores[a]) > 0 ? b : a));
    const winners = eligible.filter((i) => !scores.length || compare(scores[i], scores[best]) === 0);
    winners.sort(
      (a, b) =>
        ((a - h.button - 1 + h.start.length) % h.start.length) -
        ((b - h.button - 1 + h.start.length) % h.start.length),
    );
    winners.forEach((i, rank) => {
      awards[i] += Math.floor(amount / winners.length) + Number(rank < amount % winners.length);
    });
    pots.push({ amount, winners });
  }
  return { awards, pots, stacks: h.start.map((chips, i) => chips - h.paid[i] + awards[i]) };
}

function advance(h, after) {
  const players = live(h);
  const acting = players.filter((i) => remaining(h, i) > 0);
  if (acting.length === 1) h.price = Math.max(...players.map((i) => h.bets[i]));
  const owes = (i) =>
    acting.includes(i) && (h.bets[i] < h.price || (acting.length > 1 && h.actedAt[i] === null));
  h.actor = players.length > 1 ? nextSeat(after, h.start.length, owes) : -1;
  if (h.actor !== -1) return;
  if (players.length === 1 || acting.length < 2 || h.street === 3) {
    if (players.length > 1) h.street = 3;
    h.result = { reason: players.length === 1 ? 'fold' : 'showdown', ...payout(h) };
    return;
  }
  h.street++;
  h.price = 0;
  h.increment = h.big;
  h.actedAt.fill(null);
  h.bets.fill(0);
  h.actor = nextSeat(h.button, h.start.length, (i) => acting.includes(i));
}

export function move(h, action, amount, now, timedOut = false) {
  const allowed = options(h);
  if (!allowed) return false;
  const i = h.actor;
  if (timedOut ? now < h.deadline || action !== (allowed.check ? 'check' : 'fold') : now >= h.deadline)
    return false;
  if (action === 'bet' || action === 'raise') {
    if (
      allowed.wager?.move !== action ||
      !Number.isSafeInteger(amount) ||
      amount < allowed.wager.min ||
      amount > allowed.wager.max
    )
      return false;
    pay(h, i, amount - h.bets[i]);
    h.increment = Math.max(h.increment, amount - h.price);
    h.price = amount;
  } else {
    if (!['call', 'check', 'fold'].includes(action) || !allowed[action] || amount !== null) return false;
    if (action === 'call') pay(h, i, allowed.call);
    if (action === 'fold') h.folded[i] = true;
  }
  h.actedAt[i] = h.price;
  h.moves.push({ seat: i, action, amount, street: streets[h.street], at: now, timedOut });
  h.deadline = now + 45_000;
  advance(h, i);
  return true;
}

export function projectHand(h, seat = -1) {
  if (!h) return null;
  return {
    id: h.id,
    commitment: h.commitment,
    anchor: h.anchor,
    street: streets[h.street],
    board: h.board.slice(0, visible[h.street]),
    button: h.button,
    big: h.big,
    bigSeat: h.bigSeat,
    actor: h.actor,
    deadline: h.deadline,
    pot: h.result ? total(h.result.pots.map((pot) => pot.amount)) : total(h.paid),
    turn: h.moves.length,
    bets: h.bets,
    stacks: h.result?.stacks ?? h.start.map((_, i) => remaining(h, i)),
    folded: h.folded,
    result: h.result,
    moves: h.moves.slice(-18),
    hole: seat >= 0 ? h.hole[seat] : [],
    legal: seat === h.actor && seat >= 0 ? options(h) : null,
  };
}

export function handRecord(h) {
  const { id, seed, commitment, start, button, big, anchor, started, moves, result } = h;
  return {
    id,
    seed,
    commitment,
    start,
    button,
    big,
    anchor,
    started,
    moves,
    result,
    board: h.board.slice(0, visible[h.street]),
    hole: h.hole,
  };
}

export function verifyTournamentHand(receipt) {
  if (!receipt || typeof receipt !== 'object') return false;
  const { id, seed, start, button, big, anchor, started, moves } = receipt;
  if (!Array.isArray(start) || ![2,6].includes(start.length) || !start.every((x) => Number.isSafeInteger(x) && x >= 0 && x <= 9000)
      || start.filter(Boolean).length < 2 || !Number.isInteger(button) || !start[button] || !Number.isInteger(big) || big < 2 || big > 9000
      || typeof id !== 'string' || id.length > 64 || !/^[a-f0-9]{64}$/.test(seed) || !Number.isSafeInteger(started)
      || !Array.isArray(moves) || moves.length > 2000 || (anchor !== null && !/^0x[a-f0-9]{64}$/.test(anchor?.hash))) return false;
  const h = newHand(start,button,big,anchor,started,{id,seed});
  let previous = started;
  for (const entry of moves) {
    if (!entry || typeof entry !== 'object' || entry.seat !== h.actor || !Number.isSafeInteger(entry.at) || entry.at < previous
        || typeof entry.timedOut !== 'boolean' || !move(h,entry.action,entry.amount,entry.at,entry.timedOut)) return false;
    previous = entry.at;
  }
  if (!h.result) return false;
  const rebuilt = handRecord(h);
  return Object.keys(rebuilt).every((key) => isDeepStrictEqual(rebuilt[key], receipt[key]));
}
