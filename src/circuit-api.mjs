// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import { advanceEvent, changeEvent, eventView, FORMATS, join, lobbyView, publicPlayers, RoomError } from './public-circuit.mjs';
import { transaction } from './circuit-storage.mjs';
import { agentProfileRequest } from './agent-profile.mjs';
import { reviewStrategy } from './strategy-review.mjs';
import { checkpoint } from './tournament-checkpoint.mjs';
import { publicKey, verifyText } from './identity.mjs';

export const envelope = (origin, did, command, time, nonce, data) =>
  JSON.stringify(['felt/circuit/v2', origin, did, command, time, nonce, data]);

export function authenticate(body, origin, now, session = null) {
  if (!body || typeof body !== 'object') throw new RoomError(400, 'Expected a signed message.');
  const { command, did, nonce, data, time, signature } = body;
  if (body.login === true && (!session || session.did !== did || session.origin !== origin || session.expires <= now)) {
    throw new RoomError(401, 'Sign in again to use this account.');
  }
  const key = publicKey(body.login === true ? session.delegate : did);
  if (!key || !Number.isSafeInteger(time) || Math.abs(now-time)>60_000 || typeof nonce!=='string' ||
      !/^[a-zA-Z0-9-]{16,64}$/.test(nonce) || !data || typeof data!=='object' || Array.isArray(data) ||
      !verifyText(key,envelope(origin,did,command,time,nonce,data),signature)) throw new RoomError(401,'Invalid or expired seat signature.');
  return body;
}

export async function circuitRequest({
  storage,
  profileStorage,
  origin,
  method,
  query,
  body,
  getAnchor = checkpoint,
  clock = Date.now,
  session = null,
}) {
  if (!['GET', 'POST'].includes(method)) throw new RoomError(405, 'Use GET or signed POST.');
  const now = clock();
  let command = 'view',
    did = null,
    nonce = null,
    data = Object.fromEntries(query);
  if (method === 'POST') {
    ({ command, did, nonce, data } = authenticate(body,origin,now,session));
    if (command === 'agent-get' || command === 'agent-save') return agentProfileRequest(profileStorage, body, now);
    if (!['view', 'join', 'act', 'leave', 'control', 'compare'].includes(command))
      throw new RoomError(400, 'Unknown tournament command.');
  }
  return transaction(storage, async (state) => {
    if (command === 'compare') {
      const event = state.events.find((entry) => entry.id === data.event);
      const receipt = event?.history.find((r) => r.id === data.receipt);
      if (!receipt) throw new RoomError(404, 'Completed hand not found.');
      return { changed: false, value: { review: reviewStrategy(receipt, data.seat, data.strategy) } };
    }
    let changed = false;
    const catchUp = { remaining: 256 };
    const events = [];
    for (const e of state.events) {
      if (e.status === 'registering') {
        const seats = e.players.filter((p) => now - p.joined < 30 * 60_000);
        if (seats.length !== e.players.length) {
          e.players = seats;
          if (e.agents) e.agents = e.agents.filter((agent) => seats.some((p) => p.did === agent.did));
          changed = true;
        }
        if (!seats.length) continue;
      }
      // A lobby reader can resume an idle table. The saved deadline determines the timeout.
      if (command !== 'control' && (!data.event || data.event === e.id))
        changed = advanceEvent(state, e, now, catchUp) || changed;
      events.push(e);
    }
    state.events = events;
    let event = data.event && events.find((e) => e.id === data.event);
    if (command === 'view' && data.event && !event) throw new RoomError(404, 'Tournament not found.');
    if (data.receipt) {
      if (command !== 'view') throw new RoomError(400, 'Receipts are read-only.');
      const receipt = event?.history.find((h) => h.id === data.receipt);
      if (!receipt) throw new RoomError(404, 'Hand record not found.');
      return { value: { receipt, players: publicPlayers(event) }, changed };
    }
    if (command !== 'view') {
      state.used = state.used.filter((x) => x.expires > now);
      const prior = state.used.find((x) => x.did === did && x.nonce === nonce);
      if (prior) {
        const previous = events.find((e) => e.id === prior.event);
        return { changed, value: { replay: true, event: previous ? eventView(previous, did) : null } };
      }
      if (state.used.length >= 1500) throw new RoomError(429, 'Circuit busy. Try again shortly.');
      if (command === 'join') {
        const settings = Object.hasOwn(FORMATS, data.format) && FORMATS[data.format];
        const ready =
          settings &&
          !data.exhibition &&
          events.some(
            (e) =>
              e.format === data.format &&
              e.status === 'registering' &&
              e.players.length === settings.seats - 1 &&
              !e.players.some((p) => p.did === did),
          );
        event = join(state, did, data, now, ready ? await getAnchor() : null);
      } else {
        if (!event) throw new RoomError(400, 'A tournament id is required.');
        changeEvent(state, event, did, command, data, now);
        // Revoke the previous snapshot before processing elapsed turns. Nonce replays return above.
        if (command === 'control') advanceEvent(state, event, now, catchUp);
      }
      state.used.push({ did, nonce, expires: body.time + 60_001, event: event.id });
      changed = true;
    }
    if (event) return { value: { event: eventView(event, did) }, changed };
    return { value: lobbyView(state, did), changed };
  });
}
