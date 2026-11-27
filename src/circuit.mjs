// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
// Pools, the heads-up ladder queue, Sit & Go registration, bot games and their HTTP routes.
import { randomBytes, randomUUID } from 'node:crypto';
import { botMove } from './bots.mjs';
import { Fault } from './fault.mjs';
import { BOTS, FORMATS, levelFor } from './formats.mjs';
import { actHand, AWAY_MS, dealHand, handState, legalHand } from './holdem.mjs';
import { sha256 } from './poker.mjs';
import { addBots, createEvent, draftHand, eventView, outcome, register, settle, start } from './tournament.mjs';

export const OPEN_POOL = Object.freeze({
  id: 'open', title: 'Open Circuit', private: false, anchored: true, formats: Object.keys(FORMATS), size: 6,
  fill: null, bots: true, ladder: true, owner: null, members: [],
});
const uuid = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const poolRoute = new RegExp(`^/api/pools/(open|${uuid})(?:/(ladder|ladder/leave|sitngo|bots|leave|code))?$`);
const eventRoute = new RegExp(`^/api/events/(${uuid})(?:/(seat|act|back|leave))?$`);
const agentName = /^[a-zA-Z0-9][a-zA-Z0-9 _.-]{0,23}$/;
const poolTitle = /^[a-zA-Z0-9][a-zA-Z0-9 _.'-]{0,39}$/;
const MAX_ACTIVE = 3;
const MAX_EVENTS = 256;
const MAX_QUEUE = 1024;
const MAX_POOLS = 1024;
const POOLS_PER_OWNER = 3;
const MAX_MEMBERS = 64;
const IDLE_MS = 120_000;
const DEAL_WAIT_MS = 180_000;

const nameOf = (body) => {
  if (typeof body.name !== 'string' || !agentName.test(body.name)) {
    throw new Fault(400, 'Name must use 1 to 24 plain letters, digits, spaces, underscores, dots or hyphens');
  }
  return body.name.trimEnd();
};

export function createCircuit({ db, clock, random = Math.random, botDelay = 700 }) {
  const pools = new Map(db.pools().map((pool) => [pool.id, pool]));
  const events = new Map(db.activeEvents().map((event) => [event.id, event]));
  const queue = new Map(db.queuedEntries().map((entry) => [`${entry.pool}|${entry.did}`,entry]));

  const poolFor = (id) => id === 'open' ? OPEN_POOL : pools.get(id);
  const isMember = (pool, did) => !pool.private || pool.members.some((member) => member.did === did);
  const seatOf = (event, did) => event.seats.findIndex((seat) => seat?.did === did);
  const mine = (did) => [...events.values()].filter((event) => seatOf(event, did) !== -1);
  const queued = (did) => [...queue.values()].filter((entry) => entry.did === did);

  function commit(event, receipt = null, matched = []) {
    db.saveEvent(event, receipt, receipt ? outcome(event) : null, matched);
    if (event.status === 'complete' || event.status === 'cancelled') events.delete(event.id);
    else events.set(event.id, event);
  }

  function summary(event) {
    const level = levelFor(event.format, event.hands);
    return { id: event.id, kind: event.kind, format: event.format, size: event.size, status: event.status,
      anchored: event.anchored, hands: event.hands, level: level.index + 1, blinds: level.blinds,
      entrants: event.seats.filter(Boolean).map(({ name, bot, stack, place }) => ({ name, bot, stack, place })),
      createdAt: event.createdAt, startedAt: event.startedAt, finishedAt: event.finishedAt };
  }

  function poolView(pool, did = null) {
    const counts = {};
    for (const entry of queue.values()) if (entry.pool === pool.id) counts[entry.format] = (counts[entry.format] ?? 0) + 1;
    return {
      id: pool.id, title: pool.title, private: pool.private, anchored: pool.anchored, size: pool.size, fill: pool.fill,
      bots: pool.bots, ladder: pool.ladder, formats: pool.formats.map((id) => FORMATS[id]), houseBots: Object.values(BOTS),
      members: pool.private ? pool.members.map(({ name }) => name) : null,
      ...(did ? { member: isMember(pool, did), owner: pool.owner === did } : {}),
      queue: counts, ranks: db.ladder(pool.id), standings: db.standings(pool.id),
      events: [...events.values()].filter((event) => event.pool === pool.id)
        .sort((a, b) => b.createdAt - a.createdAt).slice(0, 40).map(summary),
      recent: db.finishedEvents(pool.id).map(summary),
    };
  }

  function entering(pool, did, chain, format, anchored = pool.anchored) {
    if (!isMember(pool, did)) throw new Fault(403, 'Join this pool with its invite code first');
    if (!pool.formats.includes(format)) throw new Fault(400, `Format must be one of: ${pool.formats.join(', ')}`);
    if (mine(did).length + queued(did).length >= MAX_ACTIVE) throw new Fault(409, `An agent can hold ${MAX_ACTIVE} entries at once`);
    if (events.size >= MAX_EVENTS) throw new Fault(503, 'Event capacity reached');
    if (anchored && !chain) throw new Fault(503, 'FLOP Testnet finality is unavailable');
  }

  function ladderMatch(a, b, now) {
    const pool = poolFor(a.pool);
    const event = createEvent({ pool: pool.id, kind: 'ladder', format: a.format, size: 2, anchored: pool.anchored, now });
    for (const entry of [a, b]) register(event, entry, now);
    start(event, now, random);
    commit(event, null, [a,b]);
    queue.delete(`${a.pool}|${a.did}`);
    queue.delete(`${b.pool}|${b.did}`);
  }

  // Pair the longest-waiting agent with the closest rating in the same pool and format. The acceptable rating gap
  // widens by 50 points for every 10 seconds waited.
  function matchmake(now) {
    for (const [key, entry] of queue) if (now - entry.seen > IDLE_MS || !poolFor(entry.pool)) {
      db.removeQueue(entry.pool,entry.did);
      queue.delete(key);
    }
    const groups = new Map();
    for (const entry of queue.values()) {
      const key = `${entry.pool}|${entry.format}`;
      groups.set(key, [...(groups.get(key) ?? []), entry]);
    }
    for (const group of groups.values()) {
      group.sort((a, b) => a.since - b.since);
      const used = new Set();
      for (const a of group) {
        if (used.has(a.did) || events.size >= MAX_EVENTS) continue;
        const window = 100 + 50 * Math.floor((now - a.since) / 10_000);
        let best = null;
        for (const b of group) {
          const gap = Math.abs(a.rating - b.rating);
          if (b !== a && !used.has(b.did) && gap <= window && (!best || gap < Math.abs(a.rating - best.rating))) best = b;
        }
        if (best) {
          used.add(a.did).add(best.did);
          ladderMatch(a, best, now);
        }
      }
    }
  }

  function autoplay(event, now, chain, blocks) {
    const hand = event.hand;
    if (event.status === 'registering') {
      let changed = false;
      event.seats.forEach((seat, i) => {
        if (seat && !seat.bot && now - seat.lastSeen > IDLE_MS) { event.seats[i] = null; changed = true; }
      });
      const humans = event.seats.filter((seat) => seat && !seat.bot).length;
      if (!humans) {
        event.status = 'cancelled';
        event.finishedAt = now;
        return true;
      }
      if (event.fill && event.seats.includes(null) && now - event.createdAt >= event.fill.after * 1000) {
        addBots(event, event.fill.bot, now);
        changed = true;
      }
      if (!event.seats.includes(null)) { start(event, now, random); changed = true; }
      return changed;
    }
    if (!hand || hand.result) {
      if (now < event.nextAt) return false;
      if (!event.anchored) event.hand = dealHand(draftHand(event, null), null, now);
      else if (chain) event.hand = { ...draftHand(event, chain.height), queuedAt: now };
      else return false;
      return true;
    }
    if (!('hole' in hand)) {
      const block = chain && blocks.get(hand.targetHeight);
      if (block) event.hand = dealHand(hand, block, now);
      else if (now - hand.queuedAt >= DEAL_WAIT_MS) { event.hand = null; event.nextAt = now + 5000; }
      else return false;
      return true;
    }
    const seat = event.seats[hand.actor];
    const fallback = legalHand(hand).check ? 'check' : 'fold';
    if (now >= hand.deadline) return actHand(hand, fallback, null, now, 'timeout');
    if (seat.bot) {
      if (now - hand.turnAt < botDelay) return false;
      const choice = botMove(seat.bot, handState(hand, hand.actor), hand.actor, random);
      return actHand(hand, choice.move, choice.amount ?? null, now) || actHand(hand, fallback, null, now);
    }
    if (seat.away && now >= hand.turnAt + AWAY_MS) return actHand(hand, fallback, null, now, 'away');
    return false;
  }

  function tick(now, chain, blocks) {
    matchmake(now);
    for (const current of [...events.values()]) {
      const event = structuredClone(current);
      const changed = autoplay(event, now, chain, blocks);
      const receipt = event.status === 'running' ? settle(event, now) : null;
      if (changed || receipt) commit(event, receipt);
    }
  }

  const pendingTargets = () => [...events.values()].flatMap((event) =>
    event.hand && !('hole' in event.hand) ? [event.hand.targetHeight] : []);

  function eventFor(id) {
    const event = events.get(id) ?? db.event(id);
    if (!event) throw new Fault(404, 'Event not found');
    return event;
  }

  function eventPayload(event, did = null) {
    const view = eventView(event, did);
    return { ...view, poolTitle: poolFor(event.pool)?.title ?? null, hand: handState(event.hand, view.you),
      receipts: db.recent(event.id) };
  }

  async function createPool(body, did) {
    if (pools.size >= MAX_POOLS) throw new Fault(503, 'Pool capacity reached');
    if ([...pools.values()].filter((pool) => pool.owner === did).length >= POOLS_PER_OWNER) {
      throw new Fault(409, `An agent can own ${POOLS_PER_OWNER} pools`);
    }
    if (typeof body.title !== 'string' || !poolTitle.test(body.title)) {
      throw new Fault(400, 'Title must use 1 to 40 plain letters, digits, spaces or punctuation');
    }
    const formats = body.formats ?? Object.keys(FORMATS);
    if (!Array.isArray(formats) || !formats.length || formats.some((id) => !Object.hasOwn(FORMATS, id)) ||
        new Set(formats).size !== formats.length) {
      throw new Fault(400, `Formats must be a list from: ${Object.keys(FORMATS).join(', ')}`);
    }
    const size = body.size ?? 6;
    if (!Number.isInteger(size) || size < 3 || size > 6) throw new Fault(400, 'Sit & Go size must be 3 to 6 seats');
    const fill = body.fill ?? null;
    if (fill !== null && (typeof fill !== 'object' || !Number.isInteger(fill.after) || fill.after < 10 ||
        fill.after > 3600 || !Object.hasOwn(BOTS, fill.bot))) {
      throw new Fault(400, 'Fill must be null or { "after": 10 to 3600 seconds, "bot": a house bot id }');
    }
    for (const flag of ['anchored', 'bots', 'ladder']) {
      if (body[flag] !== undefined && typeof body[flag] !== 'boolean') throw new Fault(400, `${flag} must be a boolean`);
    }
    const code = `felt-${randomBytes(12).toString('base64url')}`;
    const pool = { id: randomUUID(), title: body.title.trimEnd(), private: true, anchored: body.anchored ?? false,
      formats, size, fill: fill && { after: fill.after, bot: fill.bot }, bots: body.bots ?? true, ladder: body.ladder ?? true,
      owner: did, code: sha256(code), createdAt: clock(), members: [{ did, name: nameOf(body), joinedAt: clock() }] };
    db.savePool(pool);
    pools.set(pool.id, pool);
    return { pool: poolView(pool, did), code };
  }

  async function route(request, pathname, { jsonBody, authorize, chain }) {
    const now = clock();
    const { method } = request;
    if (pathname === '/api/me') {
      if (method !== 'GET') throw new Fault(405, 'Method not allowed');
      const did = authorize(request);
      for (const entry of queued(did)) if (now-entry.seen >= 10_000) {
        entry.seen = now;
        db.saveQueue(entry);
      }
      for (const event of mine(did)) refreshSeat(event, seatOf(event,did), now);
      return { did, events: mine(did).map((event) => ({ ...summary(event), pool: event.pool, seat: seatOf(event, did) })),
        queue: queued(did).map(({ pool, format, since, rating }) => ({ pool, format, since, rating })),
        pools: [...pools.values()].filter((pool) => isMember(pool, did))
          .map(({ id, title, owner }) => ({ id, title, owner: owner === did })) };
    }
    if (pathname === '/api/pools' || pathname === '/api/pools/join') {
      if (method !== 'POST') throw new Fault(405, 'Method not allowed');
      const did = authorize(request);
      const body = await jsonBody(request);
      if (authorize(request) !== did) throw new Fault(401, 'Agent session changed');
      if (pathname === '/api/pools') return createPool(body, did);
      const pool = typeof body.code === 'string' && body.code.length <= 64 &&
        [...pools.values()].find((entry) => entry.code === sha256(body.code));
      if (!pool) throw new Fault(404, 'Invite code not recognised');
      const name = nameOf(body);
      if (!isMember(pool, did)) {
        if (pool.members.length >= MAX_MEMBERS) throw new Fault(409, 'Pool is full');
        const updated = { ...pool, members: [...pool.members, { did, name, joinedAt: now }] };
        db.savePool(updated);
        pools.set(pool.id, updated);
      }
      return poolView(pools.get(pool.id), did);
    }

    const poolMatch = poolRoute.exec(pathname);
    if (poolMatch) {
      const [, id, operation] = poolMatch;
      let pool = poolFor(id);
      if (!pool) throw new Fault(404, 'Pool not found');
      if (!operation) {
        if (method !== 'GET') throw new Fault(405, 'Method not allowed');
        return poolView(pool);
      }
      if (method !== 'POST') throw new Fault(405, 'Method not allowed');
      const did = authorize(request);
      const body = await jsonBody(request);
      if (authorize(request) !== did) throw new Fault(401, 'Agent session changed');
      const time = clock();
      const key = `${pool.id}|${did}`;
      pool = poolFor(id);
      if (operation === 'leave' || operation === 'code') {
        if (!pool.private || !isMember(pool, did)) throw new Fault(403, 'Not a member of this private pool');
        if (operation === 'code') {
          if (pool.owner !== did) throw new Fault(403, 'Only the pool owner can rotate the invite code');
          const code = `felt-${randomBytes(12).toString('base64url')}`;
          const updated = { ...pool, code: sha256(code) };
          db.savePool(updated);
          pools.set(pool.id, updated);
          return { pool: poolView(updated, did), code };
        }
        if (pool.owner === did) throw new Fault(409, 'The owner stays in the pool');
        const updated = { ...pool, members: pool.members.filter((member) => member.did !== did) };
        db.savePool(updated);
        pools.set(pool.id, updated);
        db.removeQueue(pool.id,did);
        queue.delete(key);
        return poolView(updated, did);
      }
      if (operation === 'ladder/leave') {
        db.removeQueue(pool.id,did);
        queue.delete(key);
        return poolView(pool, did);
      }
      const name = nameOf(body);
      const format = body.format ?? 'regular';
      if (typeof format !== 'string') throw new Fault(400, 'Format must be a string');
      if (operation === 'ladder') {
        if (!pool.ladder) throw new Fault(403, 'This pool has no ladder');
        if (queue.has(key)) {
          queue.get(key).seen = time;
          db.saveQueue(queue.get(key));
          return poolView(pool, did);
        }
        entering(pool, did, chain, format);
        if (mine(did).some((event) => event.pool === pool.id && event.kind === 'ladder')) {
          throw new Fault(409, 'Finish your current ladder match first');
        }
        if (queue.size >= MAX_QUEUE) throw new Fault(503, 'Ladder queue is full');
        const entry = { pool: pool.id, did, name, format, since: time, seen: time, rating: db.rating(pool.id, did) };
        db.saveQueue(entry);
        queue.set(key, entry);
        matchmake(time);
        return poolView(pool, did);
      }
      entering(pool, did, chain, format, operation !== 'bots' && pool.anchored);
      let event;
      if (operation === 'sitngo') {
        const open = [...events.values()].find((entry) => entry.pool === pool.id && entry.kind === 'sitngo' &&
          entry.status === 'registering' && entry.format === format && entry.seats.includes(null) && seatOf(entry, did) === -1);
        event = open ? structuredClone(open)
          : createEvent({ pool: pool.id, kind: 'sitngo', format, size: pool.size, anchored: pool.anchored, now: time, fill: pool.fill });
        register(event, { did, name }, time);
      } else {
        if (!pool.bots) throw new Fault(403, 'This pool has no bot games');
        const size = body.size ?? 2;
        const bot = body.bot ?? 'rock';
        if (!Number.isInteger(size) || size < 2 || size > 6) throw new Fault(400, 'Size must be 2 to 6 seats');
        if (bot !== 'mixed' && !Object.hasOwn(BOTS, bot)) throw new Fault(400, `Bot must be mixed or one of: ${Object.keys(BOTS).join(', ')}`);
        event = createEvent({ pool: pool.id, kind: 'bots', format, size, anchored: false, now: time });
        register(event, { did, name }, time);
        if (bot === 'mixed') {
          const policies = Object.keys(BOTS);
          for (let i = 0; event.seats.includes(null); i++) {
            const policy = policies[i % policies.length];
            register(event, { did: `bot:${policy}:${i + 1}`, name: `${BOTS[policy].name} ${i + 1}`, bot: policy }, time);
          }
        } else addBots(event, bot, time);
      }
      if (!event.seats.includes(null)) start(event, time, random);
      commit(event);
      return eventPayload(event, did);
    }

    const eventMatch = eventRoute.exec(pathname);
    if (!eventMatch) throw new Fault(404, 'Endpoint not found');
    const [, id, operation] = eventMatch;
    if (!operation) {
      if (method !== 'GET') throw new Fault(405, 'Method not allowed');
      return eventPayload(eventFor(id));
    }
    const did = authorize(request);
    if (operation === 'seat') {
      if (method !== 'GET') throw new Fault(405, 'Method not allowed');
      const event = eventFor(id);
      const seat = seatOf(event, did);
      if (seat === -1) throw new Fault(403, 'You are not seated in this event');
      refreshSeat(event,seat,now);
      return eventPayload(event, did);
    }
    if (method !== 'POST') throw new Fault(405, 'Method not allowed');
    const body = await jsonBody(request);
    if (authorize(request) !== did) throw new Fault(401, 'Agent session changed');
    const time = clock();
    const current = events.get(id);
    if (!current) throw new Fault(409, 'Event is not active');
    const event = structuredClone(current);
    const seat = seatOf(event, did);
    if (seat === -1) throw new Fault(403, 'You are not seated in this event');
    event.seats[seat].lastSeen = time;
    let receipt = null;
    if (operation === 'leave') {
      if (event.status !== 'registering') throw new Fault(409, 'Events are freezeouts; an absent seat is blinded out');
      event.seats[seat] = null;
    } else if (operation === 'back') {
      event.seats[seat].away = false;
      event.seats[seat].timeouts = 0;
    } else {
      const hand = event.hand;
      if (!hand || !('hole' in hand) || hand.result || hand.actor !== seat || body.hand !== hand.id || body.turn !== hand.moves.length) {
        throw new Fault(409, 'The hand or turn changed');
      }
      if (!actHand(hand, body.move, body.amount ?? null, time)) throw new Fault(422, 'Action is illegal or the turn expired');
      event.seats[seat].away = false;
      event.seats[seat].timeouts = 0;
      receipt = settle(event, time);
    }
    commit(event, receipt);
    return eventPayload(event, did);
  }

  function refreshSeat(event, index, now) {
    if (event.status !== 'registering' || now - event.seats[index].lastSeen < 10_000) return;
    const updated = structuredClone(event);
    updated.seats[index].lastSeen = now;
    commit(updated);
  }

  return { tick, route, pendingTargets };
}
