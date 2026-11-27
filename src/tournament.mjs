// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
// Single-table freezeout events: heads-up ladder matches, Sit & Go tournaments and games against house bots.
import { randomUUID } from 'node:crypto';
import { BOTS, FORMATS, levelFor, pointsTable } from './formats.mjs';
import { handReceipt, prepareHand } from './holdem.mjs';

export const HAND_PAUSE_MS = 2500;
export const KINDS = ['ladder', 'sitngo', 'bots'];
const isBot = (seat) => Boolean(seat?.bot);

export function createEvent({ pool, kind, format, size, anchored, now, fill = null }) {
  if (!KINDS.includes(kind) || !FORMATS[format] || !Number.isInteger(size) || size < 2 || size > 6) {
    throw new Error('Invalid event settings');
  }
  return { id: randomUUID(), pool, kind, format, size, anchored: Boolean(anchored), fill, status: 'registering',
    createdAt: now, startedAt: null, finishedAt: null, seats: Array(size).fill(null), button: 0, hands: 0,
    hand: null, nextAt: null, places: [], settled: null };
}

export function register(event, { did, name, bot = null }, now) {
  const seat = event.seats.indexOf(null);
  if (event.status !== 'registering' || seat === -1) throw new Error('Event is full or started');
  event.seats[seat] = { did, name, bot, stack: 0, away: false, timeouts: 0, lastSeen: now, place: null, points: 0 };
  return seat;
}

export function addBots(event, policy, now) {
  const taken = event.seats.filter(isBot).length;
  let number = taken;
  while (event.seats.includes(null)) {
    number++;
    register(event, { did: `bot:${policy}:${number}`, name: `${BOTS[policy].name} ${number}`, bot: policy }, now);
  }
}

export function start(event, now, random = Math.random) {
  const entrants = event.seats.filter(Boolean);
  for (let i = entrants.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [entrants[i], entrants[j]] = [entrants[j], entrants[i]];
  }
  event.seats = Array.from({ length: event.size }, (_, i) => entrants[i] ?? null);
  for (const seat of entrants) seat.stack = FORMATS[event.format].stack;
  const occupied = event.seats.flatMap((seat, i) => seat ? [i] : []);
  event.button = occupied[Math.floor(random() * occupied.length)];
  event.status = 'running';
  event.startedAt = now;
  event.nextAt = now;
}

export function draftHand(event, targetHeight) {
  const { blinds } = levelFor(event.format, event.hands);
  return prepareHand({
    players: event.seats.map((seat) => seat && seat.stack > 0 ? { did: seat.did, name: seat.name } : null),
    stacks: event.seats.map((seat) => seat && seat.stack > 0 ? seat.stack : 0),
    button: event.button, blinds, turnMs: FORMATS[event.format].turnMs,
    targetHeight: event.anchored ? targetHeight : null, context: { event: event.id, number: event.hands + 1 },
  });
}

function rank(event, entries, firstPlace) {
  // Seats sharing a value share the better place and split that span of points evenly.
  const table = pointsTable(event.size);
  let place = firstPlace;
  for (let i = 0; i < entries.length;) {
    let j = i;
    while (j < entries.length && entries[j].value === entries[i].value) j++;
    const span = table.slice(place - 1, place - 1 + j - i);
    const points = Math.floor(span.reduce((sum, value) => sum + value, 0) / (j - i));
    for (const { seat } of entries.slice(i, j)) {
      const entry = event.seats[seat];
      entry.place = place;
      entry.points = points;
      event.places.push({ seat, did: entry.did, name: entry.name, bot: entry.bot, place, points });
    }
    place += j - i;
    i = j;
  }
}

// Applies a finished hand to the event and returns its receipt. Seats busted in the same hand finish in order of the
// chips they started that hand with.
export function settle(event, now) {
  const hand = event.hand;
  if (!hand?.result || event.settled === hand.id) return null;
  event.settled = hand.id;
  const busted = [];
  hand.players.forEach((player, i) => {
    if (!player) return;
    const seat = event.seats[i];
    seat.stack = hand.stacks[i] + hand.result.net[i];
    const own = hand.moves.filter((move) => move.seat === i);
    if (own.some((move) => move.auto === null)) seat.timeouts = 0;
    seat.timeouts += own.filter((move) => move.auto === 'timeout').length;
    if (!seat.bot && seat.timeouts >= 2) seat.away = true;
    if (seat.stack === 0) busted.push({ seat: i, value: hand.stacks[i] });
  });
  event.hands++;
  const alive = event.seats.flatMap((seat, i) => seat && seat.stack > 0 ? [i] : []);
  rank(event, busted.sort((a, b) => b.value - a.value), alive.length + 1);
  const humansLeft = alive.some((i) => !isBot(event.seats[i]));
  if (alive.length <= 1 || (event.kind === 'bots' && !humansLeft)) {
    rank(event, alive.map((seat) => ({ seat, value: event.seats[seat].stack })).sort((a, b) => b.value - a.value), 1);
    event.places.sort((a, b) => a.place - b.place);
    event.status = 'complete';
    event.finishedAt = now;
    event.nextAt = null;
  } else {
    const size = event.size;
    for (let step = 1; step <= size; step++) {
      const seat = (event.button + step) % size;
      if (event.seats[seat]?.stack > 0) { event.button = seat; break; }
    }
    event.nextAt = now + HAND_PAUSE_MS;
  }
  return handReceipt(hand);
}

// Ladder and standings updates for a completed event. House bots never earn rating or points.
export function outcome(event) {
  if (event.status !== 'complete' || event.kind === 'bots') return null;
  const humans = event.places.filter((entry) => !entry.bot);
  if (event.kind === 'ladder') {
    const [winner, loser] = humans;
    return winner && loser ? { type: 'ladder', pool: event.pool, winner, loser } : null;
  }
  return { type: 'standings', pool: event.pool, rows: humans.map(({ did, name, place, points }) => ({ did, name, place, points })) };
}

export function eventView(event, did = null) {
  const level = levelFor(event.format, event.hands);
  const you = did ? event.seats.findIndex((seat) => seat?.did === did) : -1;
  return {
    id: event.id, pool: event.pool, kind: event.kind, format: FORMATS[event.format], size: event.size,
    anchored: event.anchored, status: event.status, createdAt: event.createdAt, startedAt: event.startedAt,
    finishedAt: event.finishedAt, hands: event.hands, level: level.index + 1, blinds: level.blinds,
    nextLevelIn: level.handsLeft, button: event.button, fill: event.fill,
    seats: event.seats.map((seat) => seat && { did: seat.did, name: seat.name, bot: seat.bot, stack: seat.stack,
      away: seat.away, place: seat.place, points: seat.points }),
    places: event.places, you, ...(you !== -1 ? { away: event.seats[you].away } : {}),
  };
}
