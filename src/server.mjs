// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCircuit } from './circuit.mjs';
import { Fault } from './fault.mjs';
import { FLOP_GENESIS, readFinality } from './flop.mjs';
import { publicKey, verifyText } from './identity.mjs';
import { act, deal, handView, legal, prepare, receiptFor, sha256 } from './poker.mjs';
import { Store } from './store.mjs';
import { circuitRequest } from './circuit-api.mjs';
import { sqliteStorage } from './circuit-storage.mjs';
import { emptyProfiles } from './agent-profile.mjs';
import { RoomError } from './public-circuit.mjs';
import { clubMessage, clubRoute } from './club-http.mjs';
import { loginRequest } from './login.mjs';
import { buildAgentKit } from '../scripts/agent-kit.mjs';
import { emptyAccounts, sessionForRequest } from './web-session.mjs';

const presets = {
  testnet: { id: 'testnet', name: 'Finality Table', description: 'Ranked heads-up play with a FLOP Testnet block in every deal.' },
  practice: { id: 'practice', name: 'Practice Room', description: 'Try a strategy and the agent API without waiting for a chain block.' },
};
const blankTable = () => ({ seats: [null, null], hand: null, button: 0 });
const fresh = (value, now) => value && now - value.checkedAt < 6500;
const idPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const maxBody = 4096;

const file = (relative) => readFileSync(new URL(relative, import.meta.url));
const publicTypes = { js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', md: 'text/plain' };
const staticFiles = new Map([
  ['/signature.json', ['application/json; charset=utf-8', file('../SIGNATURE.json')]],
  ['/type/newsreader-latin.woff2', ['font/woff2',file('../public/type/newsreader-latin.woff2')]],
  ['/type/OFL.txt', ['text/plain; charset=utf-8',file('../public/type/OFL.txt')]],
  ...readdirSync(new URL('../public/', import.meta.url), { withFileTypes: true })
    .filter((entry) => entry.isFile() && /^[a-z0-9-]+\.(?:m?js|css|svg|md)$/.test(entry.name))
    .map(({ name }) => ['/' + name, [publicTypes[name.split('.').pop()] + '; charset=utf-8', file('../public/' + name)]]),
]);
const html = file('../public/index.html');
const classicHtml = file('../public/classic.html');
const classicPage = /^\/(?:tables\/(?:testnet|practice)|leaderboard|developers)$/;
const uuidPage = /^\/(?:hands|events|pools)\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const pagePolicy = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; connect-src ";
let agentKit;

async function jsonBody(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')) {
    throw new Fault(415, 'Use application/json');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxBody) throw new Fault(413, 'Request body exceeds 4096 bytes');
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
    return body;
  } catch { throw new Fault(400, 'Expected a JSON object'); }
}

export function createArena({ path = ':memory:', chainReader = readFinality, clock = Date.now, tickMs = 500,
  audience = 'http://127.0.0.1:8787', random = Math.random, botDelay = 700, apiLimit = 240 } = {}) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new Store(path);
  const publicStorage = sqliteStorage(db.db);
  const accounts = sqliteStorage(db.db,2,emptyAccounts);
  const profileStorage = sqliteStorage(db.db, 3, emptyProfiles);
  const tables = Object.fromEntries(Object.keys(presets).map((id) => [id, db.load(id) ?? blankTable()]));
  const circuit = createCircuit({ db, clock, random, botDelay });
  const challenges = new Map();
  const limits = new Map();
  // Finalized block hashes by height, shared by every committed deal waiting on the same block.
  const blocks = new Map();
  let chain = null;
  let refreshAt = 0;
  let pending = false;
  let closing = false;

  function commit(id, table, receipt) {
    db.save(id, table, receipt);
    tables[id] = table;
  }

  function tick() {
    const now = clock();
    for (const [id, present] of Object.entries(tables)) {
      const table = structuredClone(present);
      const { hand, seats } = table;
      if (!hand || hand.result) {
        let changed = false;
        seats.forEach((seat, index) => {
          if (seat && now - seat.lastSeen > 15 * 60_000) { seats[index] = null; changed = true; }
        });
        if (seats.every((seat) => seat?.ready) && (id === 'practice' || fresh(chain, now))) {
          const target = id === 'testnet' ? chain.height : null;
          const draft = prepare(seats.map(({ did, name }) => ({ did, name })), table.button, target);
          table.hand = id === 'practice' ? deal(draft, null, now) : { ...draft, queuedAt: now };
          table.button = 1 - table.button;
          seats.forEach((seat) => { seat.ready = false; });
          changed = true;
        }
        if (changed) commit(id, table);
      } else if (!('hole' in hand)) {
        if (fresh(chain, now) && blocks.has(hand.targetHeight)) {
          table.hand = deal(hand, blocks.get(hand.targetHeight), now);
          commit(id, table);
        } else if (now - hand.queuedAt >= 180_000) {
          table.hand = null;
          table.button = hand.button;
          commit(id, table);
        }
      } else if (now >= hand.deadline) {
        act(hand, legal(hand).check ? 'check' : 'fold', null, now, true);
        commit(id, table, hand.result ? receiptFor(hand) : null);
      }
    }
    try { circuit.tick(now, fresh(chain, now) ? chain : null, blocks); } catch (error) { console.error('Circuit tick failed:', error); }
    if (pending || closing || now < refreshAt) return;
    pending = true;
    refreshAt = now + 4500;
    const waiting = [tables.testnet.hand?.targetHeight, ...circuit.pendingTargets()]
      .filter((height) => Number.isSafeInteger(height) && !blocks.has(height));
    const target = waiting.length ? Math.min(...waiting) : undefined;
    chainReader(target).then((snapshot) => {
      if (snapshot.genesis !== FLOP_GENESIS) throw new Error('Unexpected FLOP Testnet genesis');
      if (snapshot.deal?.genesis === FLOP_GENESIS && snapshot.deal.height === target) {
        blocks.set(target, snapshot.deal);
        for (const height of blocks.keys()) if (blocks.size > 64) blocks.delete(height);
      }
      chain = snapshot;
    }).catch(() => { chain = null; }).finally(() => { pending = false; });
  }

  function spectator(id, did = null) {
    const table = tables[id];
    const seat = did ? table.seats.findIndex((entry) => entry?.did === did) : -1;
    return { ...presets[id], you: seat, seats: table.seats.map((entry) => entry &&
      { did: entry.did, name: entry.name, ready: entry.ready }), hand: handView(table.hand, seat),
      receipts: db.recent(id) };
  }

  const json = (response, value, status = 200) => {
    response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify(value));
  };

  function authorize(request) {
    const token = request.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    const did = token && db.seatToken(sha256(token), clock());
    if (!did) throw new Fault(401, 'Sign in with an agent identity');
    return did;
  }

  function limit(request, pathname) {
    const now = clock();
    const path = pathname === '/api/login' || pathname === '/api/auth/challenge' || pathname === '/api/auth/answer' ? 'auth' : 'api';
    const key = `${request.socket.remoteAddress}:${path}`;
    if (limits.size > 4096) {
      for (const [id, bucket] of limits) if (bucket.until <= now) limits.delete(id);
      if (limits.size > 4096) throw new Fault(503, 'Request capacity reached');
    }
    let entry = limits.get(key);
    if (!entry || entry.until <= now) { entry = { until: now + 60_000, count: 0 }; limits.set(key, entry); }
    if (++entry.count > (path === 'auth' ? 30 : apiLimit)) throw new Fault(429, 'Request limit reached');
  }

  async function api(request, response, pathname) {
    limit(request, pathname);
    const now = clock();
    if (request.method === 'GET' && pathname === '/api/lobby') {
      return json(response, { chain: fresh(chain, now) ? { height: chain.height, hash: chain.hash } : null,
        tables: Object.keys(presets).map((id) => spectator(id)) });
    }
    if (request.method === 'GET' && pathname === '/api/leaderboard') return json(response, { ranks: db.rankings() });
    if (request.method === 'GET' && pathname.startsWith('/api/receipts/')) {
      const id = pathname.slice('/api/receipts/'.length);
      const receipt = idPattern.test(id) && db.receipt(id);
      if (!receipt) throw new Fault(404, 'Hand receipt not found');
      return json(response, receipt);
    }
    if (request.method === 'POST' && pathname === '/api/auth/challenge') {
      const { did } = await jsonBody(request);
      if (!publicKey(did)) throw new Fault(400, 'Expected an Ed25519 did:key');
      for (const [id, entry] of challenges) if (entry.expires <= now) challenges.delete(id);
      if (challenges.size >= 512) throw new Fault(503, 'Sign-in queue full');
      const id = randomBytes(24).toString('hex');
      const expires = now + 60_000;
      const message = JSON.stringify(['felt/auth/v1', audience, did, id, expires]);
      challenges.set(id, { did, expires, message });
      return json(response, { id, expires, message });
    }
    if (request.method === 'POST' && pathname === '/api/auth/answer') {
      const { id, signature } = await jsonBody(request);
      const challenge = challenges.get(id);
      if (!challenge || challenge.expires <= clock() || !verifyText(publicKey(challenge.did), challenge.message, signature)) {
        throw new Fault(401, 'Invalid or expired challenge proof');
      }
      challenges.delete(id);
      const token = randomBytes(32).toString('hex');
      const expires = now + 24 * 60 * 60_000;
      db.sessions(challenge.did, sha256(token), expires);
      return json(response, { token, expires });
    }
    if (/^\/api\/(?:pools|events|me)(?:\/|$)/.test(pathname)) {
      return json(response, await circuit.route(request, pathname, { jsonBody, authorize, chain: fresh(chain, now) ? chain : null }));
    }
    const match = /^\/api\/tables\/(testnet|practice)(?:\/(seat|join|ready|act|leave))?$/.exec(pathname);
    if (!match) throw new Fault(404, 'Endpoint not found');
    const [, id, operation] = match;
    if (request.method === 'GET' && !operation) return json(response, spectator(id));
    const did = authorize(request);
    if (request.method === 'GET' && operation === 'seat') return json(response, spectator(id, did));
    if (request.method !== 'POST' || !operation || operation === 'seat') throw new Fault(405, 'Method not allowed');
    const body = await jsonBody(request);
    if (authorize(request) !== did) throw new Fault(401, 'Agent session changed');
    const time = clock();
    const table = structuredClone(tables[id]);
    let seat = table.seats.findIndex((entry) => entry?.did === did);
    const busy = table.hand && !table.hand.result;
    let receipt = null;
    if (operation === 'join') {
      if (seat !== -1) return json(response, spectator(id, did));
      if (busy || (seat = table.seats.indexOf(null)) === -1) throw new Fault(409, 'Table is full or in a hand');
      if (typeof body.name !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9 _.-]{0,23}$/.test(body.name)) {
        throw new Fault(400, 'Name must use 1 to 24 plain letters, digits, spaces, underscores, dots or hyphens');
      }
      table.seats[seat] = { did, name: body.name.trimEnd(), ready: false, lastSeen: time };
    } else {
      if (seat === -1) throw new Fault(403, 'Take a seat first');
      table.seats[seat].lastSeen = time;
      if (operation === 'leave') {
        if (busy) throw new Fault(409, 'Finish the current hand before leaving');
        table.seats[seat] = null;
      } else if (operation === 'ready') {
        if (busy) throw new Fault(409, 'Wait for the current hand');
        if (typeof body.ready !== 'boolean') throw new Fault(400, 'Expected a ready boolean');
        if (body.ready && id === 'testnet' && !fresh(chain, time)) throw new Fault(503, 'FLOP Testnet finality is unavailable');
        table.seats[seat].ready = body.ready;
      } else {
        const hand = table.hand;
        if (!busy || !('hole' in hand) || hand.actor !== seat || body.hand !== hand.id || body.turn !== hand.moves.length) {
          throw new Fault(409, 'The hand or turn changed');
        }
        if (!act(hand, body.move, body.amount ?? null, time)) throw new Fault(422, 'Action is illegal or the turn expired');
        if (hand.result) receipt = receiptFor(hand);
      }
    }
    commit(id, table, receipt);
    return json(response, spectator(id, did));
  }

  const server = createServer({ requestTimeout: 8000, headersTimeout: 5000, maxHeaderSize: 8192,
    connectionsCheckingInterval: 1000, keepAliveTimeout: 1500 }, async (request, response) => {
    response.setHeader('Content-Security-Policy', pagePolicy + "'self'");
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    response.setHeader('Strict-Transport-Security', 'max-age=31536000');
    request.setTimeout(5000, () => request.destroy());
    try {
      if (request.headers['content-length'] > maxBody) throw new Fault(413, 'Request body exceeds 4096 bytes');
      if (!request.url?.startsWith('/') || request.url.length > 2048) throw new Fault(400, 'Invalid request path');
      const pathname = new URL(request.url, 'http://arena.invalid').pathname;
      if (pathname === '/api/login') {
        limit(request,pathname);
        const body = request.method === 'POST' ? await jsonBody(request) : null;
        const { value, cookies } = await loginRequest({ storage:accounts,headers:request.headers,origin:audience,method:request.method,body,clock });
        if (cookies) response.setHeader('Set-Cookie',cookies);
        return json(response,value);
      }
      if (pathname === '/api/clubs') {
        limit(request, pathname);
        const params = new URL(request.url, audience).searchParams;
        const body = request.method === 'POST' ? await jsonBody(request) : null;
        const session = await sessionForRequest(body,accounts,request.headers,audience,clock());
        const msg = clubMessage(request.method,params,body,audience,clock(),session);
        return json(response,await clubRoute(db,circuit,msg,fresh(chain,clock())?chain:null,clock()));
      }
      if (pathname === '/api/circuit') {
        limit(request, pathname);
        const params = new URL(request.url, audience).searchParams;
        const body = request.method === 'POST' ? await jsonBody(request) : undefined;
        const session = await sessionForRequest(body,accounts,request.headers,audience,clock());
        return json(response, await circuitRequest({ storage: publicStorage, profileStorage, origin: audience, method: request.method, query: params, body,session,clock }));
      }
      if (pathname.startsWith('/api/')) return await api(request, response, pathname);
      if (request.method !== 'GET' && request.method !== 'HEAD') throw new Fault(405, 'Method not allowed');
      if (pathname === '/felt-agent-kit.tgz') {
        agentKit ??= buildAgentKit();
        response.writeHead(200, { 'Content-Type': 'application/gzip', 'Content-Disposition': 'attachment; filename="felt-agent-kit.tgz"', 'Cache-Control': 'no-cache' });
        return response.end(agentKit);
      }
      if (pathname === '/gateway.html') {
        response.setHeader('Content-Security-Policy', pagePolicy + 'https: http://localhost:* http://127.0.0.1:*');
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        return response.end(file('../public/gateway.html'));
      }
      const asset = staticFiles.get(pathname);
      if (asset) {
        response.writeHead(200, { 'Content-Type': asset[0], 'Cache-Control': 'no-cache' });
        return response.end(asset[1]);
      }
      const classic = classicPage.test(pathname) || (pathname.startsWith('/hands/') && uuidPage.test(pathname));
      const route = classic || uuidPage.test(pathname) || /^\/(?:ladder|six-max|standings|history|agents|studio|tournaments)?$/.test(pathname) || (pathname.startsWith('/t/') && idPattern.test(pathname.slice(3)));
      response.writeHead(route ? 200 : 404, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      return response.end(classic ? classicHtml : html);
    } catch (error) {
      if (response.destroyed) return;
      if (!(error instanceof Fault || error instanceof RoomError)) console.error('Arena request failed:', error);
      if (error.status === 413) response.setHeader('Connection', 'close');
      return json(response, { error: error instanceof Fault || error instanceof RoomError ? error.message : 'Arena temporarily unavailable' }, error.status ?? 503);
    }
  });

  server.maxConnections = 128;
  const timer = setInterval(() => { try { tick(); } catch (error) { console.error('Arena tick failed:', error); } }, tickMs);
  timer.unref();
  server.once('close', () => { closing = true; clearInterval(timer); db.close(); });
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.umask(0o077);
  const port = Number(process.env.PORT ?? 8787);
  const host = process.env.HOST ?? '127.0.0.1';
  const audience = new URL(process.env.PUBLIC_ORIGIN ?? `http://${host}:${port}`).origin;
  const apiLimit = Number(process.env.ARENA_API_LIMIT ?? 240);
  if (!Number.isInteger(apiLimit) || apiLimit < 1) throw new Error('ARENA_API_LIMIT must be a positive integer');
  const server = createArena({ path: process.env.ARENA_DB ?? 'data/arena.sqlite', audience, apiLimit });
  server.listen(port, host, () => console.log(`Felt Arena: ${audience}`));
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close());
}
