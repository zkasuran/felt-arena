// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import { randomUUID } from 'node:crypto';
import { handRecord, move, newHand, nextSeat, options, projectHand } from './tournament-hand.mjs';
import { decide, validateStrategy } from '../public/strategy.mjs';

import { FORMATS } from '../public/tournament-formats.mjs';
export { FORMATS };
const names = ['Nova', 'Miso', 'Circuit', 'Jelly', 'Orbit'];
const activeLimit = 32;
const archiveLimit = 30;
const agentActionLimit = 256;
const automaticDelay = 650;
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
// Private event state is keyed by owner, independent of the public seat list and its queue order.
const agentOf = (event, did) => event.agents?.find((agent) => agent.did === did);

function snapshot(value) {
  try {
    return validateStrategy(value);
  } catch {
    refuse(400, 'Invalid agent strategy.');
  }
}

function setStrategy(event, did, strategy, now) {
  let agent = agentOf(event, did);
  if (!agent) {
    if (!strategy) return;
    agent = { did, actions: 0, last: null };
    (event.agents ??= []).push(agent);
  }
  if (strategy && agent.actions >= agentActionLimit) refuse(409, 'Agent action limit reached for this tournament.');
  agent.strategy = strategy;
  agent.enabledAt = now;
}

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
    if (!p.stack || survivors === 1) {
      const agent = agentOf(event, p.did);
      if (agent) agent.strategy = null;
    }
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

function takeDueTurn(state, event, now) {
  const h = event.hand;
  const player = event.players[h.actor];
  const agent = player.bot ? null : agentOf(event, player.did);
  const turnStart = h.moves.at(-1)?.at ?? h.started;
  let at = h.deadline;
  if (player.bot) at = Math.min(at, turnStart + automaticDelay);
  if (agent?.strategy) at = Math.min(at, Math.max(turnStart, agent.enabledAt) + automaticDelay);
  if (now < at) return false;

  const timedOut = at === h.deadline;
  const turn = h.moves.length;
  let action, amount = null, decision;
  if (timedOut) action = options(h).check ? 'check' : 'fold';
  else if (player.bot) [action, amount] = botMove(h);
  else {
    decision = decide(agent.strategy, projectHand(h, h.actor));
    ({ move: action, amount } = decision);
  }
  if (!move(h, action, amount, at, timedOut)) throw new Error('Invalid automatic tournament move');
  if (decision) {
    agent.last = { hand: h.id, turn, move: action, amount, reason: decision.reason };
    if (++agent.actions >= agentActionLimit) agent.strategy = null;
  }
  if (h.result) finishHand(state, event, at);
  return true;
}

// No timers in a serverless instance: each observer catches up due turns from saved deadlines.
export function advanceEvent(state, event, now, budget = { remaining: 64 }) {
  let changed = false;
  for (let step = 0; step < 64 && budget.remaining > 0 && event.status === 'playing'; step++) {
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
    } else if (!takeDueTurn(state, event, now)) break;
    budget.remaining--;
    changed = true;
  }
  return changed;
}

export function publicPlayers(event) {
  return event.players.map(({ did, name, bot, stack, place, joined }) => ({ did, name, bot, stack, place, joined }));
}

export function eventView(event, did) {
  const { id, format, exhibition, status, created, ended, number, nextDeal, anchor, serial } = event;
  const you = seatOf(event, did);
  const owner = you >= 0 && !event.players[you].bot;
  const agent = owner && agentOf(event, did);
  return {
    id,
    format,
    exhibition,
    status,
    players: publicPlayers(event),
    created,
    ended,
    number,
    nextDeal,
    anchor,
    serial,
    you,
    ...(owner ? { agent: { enabled: Boolean(agent?.strategy), last: agent?.last ?? null } } : {}),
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

export function join(state, did, { format, name, exhibition = false, strategy }, now, anchor) {
  if (
    !Object.hasOwn(FORMATS, format) ||
    typeof exhibition !== 'boolean' ||
    typeof name !== 'string' ||
    !/^[\w][\w .-]{0,23}$/.test(name)
  )
    refuse(400, 'Choose a format and a name of 1 to 24 characters.');
  const policy = strategy === undefined ? null : snapshot(strategy);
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
  if (policy) setStrategy(event, did, policy, now);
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
  if (command === 'control') {
    if (event.players[i].bot) refuse(403, 'House seats do not accept agent controls.');
    if (event.status === 'finished' || event.players[i].place) refuse(409, 'Your tournament has ended.');
    if (Object.keys(data).length !== 2 || data.event !== event.id || !Object.hasOwn(data, 'strategy'))
      refuse(400, 'Control requires a tournament id and a strategy or null.');
    setStrategy(event, did, data.strategy === null ? null : snapshot(data.strategy), now);
    return;
  }
  if (command === 'leave') {
    if (event.status !== 'registering') refuse(409, 'Registration closed when the match began.');
    event.players.splice(i, 1);
    if (event.agents) event.agents = event.agents.filter((agent) => agent.did !== did);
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
