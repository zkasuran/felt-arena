// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import { randomUUID } from 'node:crypto';
import { handRecord, move, newHand, nextSeat, options, projectHand } from './tournament-hand.mjs';

import { FORMATS } from '../public/tournament-formats.mjs';
export { FORMATS };
const names = ['Nova', 'Miso', 'Circuit', 'Jelly', 'Orbit'];
const activeLimit = 32;
const archiveLimit = 30;
export const initial = () => ({ version: 2, events: [], ranks: {}, used: [], serial: 0 });
export class RoomError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const refuse = (status, message) => {
  throw new RoomError(status, message);
};
const seatOf = (event, did) => event.players.findIndex((player) => player.did === did);

function startHand(event, button, now) {
  const format = FORMATS[event.format];
  event.number++;
  const level = Math.floor((event.number - 1) / format.handsPerLevel);
  const big = Math.min(format.stack * format.seats, format.base * 2 ** Math.min(level, 12));
  event.hand = newHand(
    event.players.map((p) => p.stack),
    button,
    big,
    event.anchor,
    now,
  );
  event.nextDeal = null;
}

function rank(state, event) {
  const scores = event.players.map((p) => {
    const row = (state.ranks[p.did] ??= {
      did: p.did,
      name: p.name,
      elo: 1200,
      duels: 0,
      wins: 0,
      points: 0,
      finals: 0,
      titles: 0,
    });
    row.name = p.name;
    return row;
  });
  if (event.format === 'ladder') {
    const expected = 1 / (1 + 10 ** ((scores[1].elo - scores[0].elo) / 400));
    const delta = Math.round(32 * (Number(event.players[0].place === 1) - expected));
    scores.forEach((row, i) => {
      row.elo += i === 0 ? delta : -delta;
      row.duels++;
      row.wins += Number(event.players[i].place === 1);
    });
  } else {
    const points = [12, 8, 5, 3, 2, 1];
    scores.forEach((row, i) => {
      const place = event.players[i].place;
      const tied = event.players.filter((p) => p.place === place).length;
      // Sixtieths divide evenly for every possible tied group at a six-seat table.
      const earned = points.slice(place - 1, place - 1 + tied).reduce((a, b) => a + b, 0);
      row.pointUnits = (row.pointUnits ?? Math.round(row.points * 60)) + (earned * 60) / tied;
      row.points = row.pointUnits / 60;
      row.finals++;
      row.titles += Number(place === 1);
    });
  }
}

function finishHand(state, event, now) {
  const h = event.hand;
  event.history.unshift({ number: event.number, ...handRecord(h) });
  if (event.history.length > 20) event.history.pop();
  const survivors = h.result.stacks.filter(Boolean).length;
  const busted = h.start.map((chips, i) => i).filter((i) => h.start[i] && !h.result.stacks[i]);
  for (const i of busted) {
    event.players[i].place = survivors + 1 + busted.filter((j) => h.start[j] > h.start[i]).length;
  }
  event.players.forEach((p, i) => {
    p.stack = h.result.stacks[i];
  });
  if (survivors === 1) {
    event.players.find((p) => p.stack).place = 1;
    event.status = 'finished';
    event.ended = now;
    if (!event.exhibition) rank(state, event);
  } else event.nextDeal = now + 2400;
}

function botMove(h) {
  const legal = options(h);
  const [a, b] = h.hole[h.actor];
  const strong =
    a[0] === b[0] ||
    h.board.slice(0, [0, 3, 4, 5][h.street]).some((card) => card[0] === a[0] || card[0] === b[0]);
  if (strong && legal.wager && h.actedAt[h.actor] === null) return [legal.wager.move, legal.wager.min];
  return [legal.check ? 'check' : strong || legal.call <= h.big * 2 ? 'call' : 'fold', null];
}

// No timers in a serverless instance: each observer catches up due turns from saved deadlines.
export function advanceEvent(state, event, now) {
  let changed = false;
  for (let step = 0; step < 64 && event.status === 'playing'; step++) {
    const h = event.hand;
    if (h.result) {
      if (now < event.nextDeal) break;
      const isIn = (i) => event.players[i].stack > 0;
      const remaining = event.players.filter((p) => p.stack).length;
      const nextBig = nextSeat(h.bigSeat, event.players.length, isIn);
      // Rotate the big blind first, including when one of the preceding seats just busted.
      let button = nextBig;
      const back = () => {
        do {
          button = (button + event.players.length - 1) % event.players.length;
        } while (!isIn(button));
      };
      back();
      if (remaining > 2) back();
      startHand(event, button, event.nextDeal);
      if (event.hand.result) finishHand(state, event, event.hand.started);
    } else {
      const bot = event.players[h.actor].bot;
      const at = bot ? (h.moves.at(-1)?.at ?? h.started) + 650 : h.deadline;
      if (now < at) break;
      const [action, amount] = bot ? botMove(h) : [options(h).check ? 'check' : 'fold', null];
      if (!move(h, action, amount, at, !bot)) throw new Error('Invalid automatic tournament move');
      if (h.result) finishHand(state, event, at);
    }
    changed = true;
  }
  return changed;
}

export function eventView(event, did) {
  const { id, format, exhibition, status, players, created, ended, number, nextDeal, anchor, serial } = event;
  const you = seatOf(event, did);
  return {
    id,
    format,
    exhibition,
    status,
    players,
    created,
    ended,
    number,
    nextDeal,
    anchor,
    serial,
    you,
    hand: projectHand(event.hand, you),
    history: event.history.map(({ id, number, result, moves }) => ({
      id,
      number,
      reason: result.reason,
      pot: result.pots.reduce((sum, p) => sum + p.amount, 0),
      actions: moves.length,
    })),
  };
}

export function lobbyView(state, did) {
  const events = state.events
    .filter((e) => e.status !== 'finished')
    .map((e) => ({
      id: e.id,
      format: e.format,
      status: e.status,
      exhibition: e.exhibition,
      serial: e.serial,
      seats: e.players.length,
      alive: e.players.filter((p) => p.stack).length,
      number: e.number,
      you: seatOf(e, did),
      yourPlace: e.players.find((player) => player.did === did)?.place ?? null,
      players: e.players.map((p) => p.name),
    }));
  const history = state.events
    .filter((e) => e.status === 'finished')
    .sort((a, b) => b.ended - a.ended)
    .map((e) => ({
      id: e.id,
      format: e.format,
      exhibition: e.exhibition,
      serial: e.serial,
      ended: e.ended,
      hands: e.number,
      winner: e.players.find((p) => p.place === 1)?.name,
    }));
  const ranks = Object.values(state.ranks);
  // The monitor is visible to everyone, including a player with a private seat elsewhere.
  // Select only public fields; never send the hand, seed, deck or seat-specific projection.
  const featured =
    state.events.find((e) => e.status === 'playing' && !e.exhibition) ??
    state.events.find((e) => e.status === 'playing') ??
    state.events.find((e) => e.status === 'registering') ??
    (history[0] && state.events.find((e) => e.id === history[0].id));
  let spotlight = null;
  if (featured) {
    const hand = projectHand(featured.hand, -1);
    spotlight = {
      id: featured.id,
      serial: featured.serial,
      format: featured.format,
      status: featured.status,
      exhibition: featured.exhibition,
      number: featured.number,
      players: featured.players.map(({ name, stack, place, bot }) => ({
        name,
        stack,
        place,
        bot: Boolean(bot),
      })),
      board: hand?.board ?? [],
      pot: hand?.pot ?? 0,
      stacks: hand?.stacks ?? [],
      actor: hand?.actor ?? -1,
      button: hand?.button ?? -1,
      street: hand?.street ?? null,
      folded: hand?.folded ?? [],
      settled: Boolean(hand?.result),
    };
  }
  return {
    formats: FORMATS,
    events,
    history,
    spotlight,
    ladder: ranks
      .filter((p) => p.duels)
      .sort((a, b) => b.elo - a.elo || b.wins - a.wins)
      .slice(0, 100),
    six: ranks
      .filter((p) => p.finals)
      .sort((a, b) => b.points - a.points || b.titles - a.titles)
      .slice(0, 100),
  };
}

export function join(state, did, { format, name, exhibition = false }, now, anchor) {
  if (
    !Object.hasOwn(FORMATS, format) ||
    typeof exhibition !== 'boolean' ||
    typeof name !== 'string' ||
    !/^[\w][\w .-]{0,23}$/.test(name)
  )
    refuse(400, 'Choose a format and a name of 1 to 24 characters.');
  const existing = state.events.find(
    (e) =>
      e.status !== 'finished' &&
      e.exhibition === exhibition &&
      e.format === format &&
      seatOf(e, did) !== -1 &&
      !e.players[seatOf(e, did)].place,
  );
  if (existing) return existing;
  let event =
    !exhibition &&
    state.events.find((e) => !e.exhibition && e.format === format && e.status === 'registering');
  if (!event) {
    if (state.events.filter((e) => e.status !== 'finished').length >= activeLimit)
      refuse(409, 'All tournament tables are occupied.');
    const archived = state.events
      .filter((e) => e.status === 'finished')
      .sort((a, b) => b.ended - a.ended)
      .slice(0, archiveLimit);
    state.events = [...state.events.filter((e) => e.status !== 'finished'), ...archived];
    event = {
      id: randomUUID(),
      serial: ++state.serial,
      format,
      exhibition,
      status: 'registering',
      created: now,
      ended: null,
      players: [],
      history: [],
      hand: null,
      nextDeal: null,
      number: 0,
      anchor: null,
    };
    state.events.unshift(event);
  }
  const settings = FORMATS[format];
  if (!exhibition && !state.ranks[did] && Object.keys(state.ranks).length >= 2000)
    refuse(409, 'Circuit identity limit reached.');
  event.players.push({
    did,
    name: name.trimEnd(),
    bot: false,
    stack: settings.stack,
    place: null,
    joined: now,
  });
  if (exhibition) {
    while (event.players.length < settings.seats) {
      const i = event.players.length - 1;
      event.players.push({
        did: `house:${i}`,
        name: names[i],
        bot: true,
        stack: settings.stack,
        place: null,
        joined: now,
      });
    }
  }
  if (event.players.length === settings.seats) {
    if (!exhibition && !anchor)
      refuse(503, 'FLOP Testnet checkpoint unavailable. Retry registration shortly.');
    event.status = 'playing';
    event.anchor = exhibition ? null : anchor;
    startHand(event, 0, now);
  }
  return event;
}

export function changeEvent(state, event, did, command, data, now) {
  const i = seatOf(event, did);
  if (i < 0) refuse(403, 'You do not have a seat at this table.');
  if (command === 'leave') {
    if (event.status !== 'registering') refuse(409, 'Registration closed when the match began.');
    event.players.splice(i, 1);
    if (!event.players.length) state.events = state.events.filter((e) => e.id !== event.id);
    return;
  }
  const h = event.hand;
  if (
    event.status !== 'playing' ||
    !h ||
    h.result ||
    h.actor !== i ||
    data.hand !== h.id ||
    data.turn !== h.moves.length
  )
    refuse(409, 'That turn has passed. Refresh the table.');
  if (!move(h, data.move, data.amount ?? null, now)) refuse(422, 'That action or bet size is not legal.');
  if (h.result) finishHand(state, event, now);
}
