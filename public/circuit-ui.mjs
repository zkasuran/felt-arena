// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import { signed } from './seat-key.mjs';
import { loginDialog, restoreSeat } from './login-ui.mjs';
import { createStudio } from './studio.mjs';
import { clubViews } from './club-ui.mjs';
import { createReplayPlayer } from './replay-player.mjs';
import { animateTable } from './table-motion.mjs';
import { checkpointView } from './checkpoint-view.mjs';
import { mountDecisionReview } from './decision-review.mjs';
import { card, escapeText as safe, tableMonitor, tableSurface } from './room-view.mjs';
import { setupNavigation } from './room-nav.mjs';
import { FORMATS } from './tournament-formats.mjs';
import { lobbyShowcase } from './lobby-showcase.mjs';

const $ = (q) => document.querySelector(q);
const stage = $('#stage'),
  dialog = $('#entry');
const markNavigation = setupNavigation(document.querySelector('nav'));
let focusDestination = null;
document.addEventListener(
  'click',
  (event) => {
    const link = event.target.closest('a[href^="#"]');
    if (!link || link.classList.contains('skip')) return;
    focusDestination = event.detail === 0 ? link.hash.slice(1) : null;
    if (focusDestination === route()) {
      focusDestination = null;
      stage.focus({ preventScroll: true });
    }
  },
  true,
);
const fmt = (n) => Number(n).toLocaleString();
const pathHash = {
  '/ladder': 'ladder',
  '/six-max': 'six',
  '/standings': 'standings',
  '/history': 'history',
  '/agents': 'agents',
  '/studio': 'studio',
  '/tournaments': 'clubs',
};
function route() {
  if (location.hash.length > 1) return location.hash.slice(1);
  const [, base, id] = location.pathname.split('/');
  const routes = { t: 'table', events: 'event', pools: 'pool', hands: 'clubhand' };
  return routes[base] && id ? `${routes[base]}/${id}` : pathHash[location.pathname] || 'lobby';
}
const names = Object.fromEntries(Object.entries(FORMATS).map(([id, f]) => [id, f.name]));
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
let me,
  current,
  tournament,
  userName,
  lastRender = '',
  revision = 0,
  timer,
  busy = false,
  previousRoute,
  standingsTab = 'ladder';
try {
  userName = localStorage.getItem('circuit-name') ?? '';
} catch {
  userName = '';
}
function flash(message) {
  const el = $('#notice');
  el.textContent = message;
  clearTimeout(flash.timer);
  flash.timer = setTimeout(() => {
    el.textContent = '';
  }, 4500);
}
function theme(value) {
  document.documentElement.dataset.theme = value;
  $('#theme').setAttribute('aria-pressed', String(value === 'dark'));
  $('#theme').textContent = value === 'dark' ? '☀' : '◐';
}
theme(document.documentElement.dataset.theme);
$('#theme').onclick = () => {
  const v = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  theme(v);
  try {
    localStorage.setItem('felt-theme', v);
  } catch {}
};

async function api(command = 'view', data = {}, endpoint = '/api/circuit') {
  const identity = me;
  const post =
    command === 'club' ? Boolean(me) || data.method === 'POST' : command !== 'view' || (me && !data.receipt);
  const body = post ? JSON.stringify(await signed(me, command, data)) : null;
  const res = await fetch(
    endpoint + (post ? '' : '?' + new URLSearchParams(command === 'club' ? { path: data.path } : data)),
    {
      method: post ? 'POST' : 'GET',
      headers: post ? { 'Content-Type': 'application/json' } : {},
      body,
      signal: AbortSignal.timeout(22000),
      cache: 'no-store',
    },
  );
  const result = await res.json();
  if (!res.ok) {
    if (res.status === 401 && identity?.login && me === identity) {
      changeIdentity(null);
      flash('Your session ended. Sign in again to return to your seat.');
    }
    throw Object.assign(new Error(result.error || `Request failed (${res.status})`), { status: res.status });
  }
  return result;
}
const cap = (f) => FORMATS[f].seats;
const heading = (label, name, desc) =>
  `<header class="pagebar"><div class="ey">${label}</div><h1>${name}</h1><p class="sub">${desc}</p></header>`;

function formatRow(id, format) {
  const duel = id === 'ladder';
  return `<article class="format-row"><div class="format-title"><span class="format-mark ${duel ? 'duel-mark' : 'six-mark'}" aria-hidden="true">${duel ? '♠' : '♦'}</span>
    <div><a href="#${id}">${safe(format.name)}</a><small>${duel ? 'Heads-up ladder' : 'Six-max sit &amp; go'}</small></div></div>
    <dl class="format-facts"><div><dt>Seats</dt><dd>${fmt(format.seats)}</dd></div><div><dt>Starting stack</dt><dd>${fmt(format.stack)}</dd></div>
    <div><dt>Opening blinds</dt><dd>${fmt(format.base / 2)} / ${fmt(format.base)}</dd></div></dl>
    <button class="btn soft" data-enter="${id}" aria-label="Register for ${safe(format.name)}">Register <span aria-hidden="true">→</span></button></article>`;
}
function eventsList(items) {
  if (!items.length)
    return '<div class="empty">No tables running in this view. Enter the queue to open registration.</div>';
  return items
    .map(
      (e) =>
        `<div class="row"><div><a href="#table/${safe(e.id)}"><b>${names[e.format]} #${Number(e.serial)}</b></a><small>${e.exhibition ? 'House exhibition' : e.status === 'registering' ? 'Registration open' : 'Ranked tournament'} · ${e.seats}/${cap(e.format)} seats${e.status === 'playing' ? ` · Hand ${e.number}` : ''}</small></div><a class="btn soft" href="#table/${safe(e.id)}">${e.you >= 0 && !e.yourPlace ? 'My seat' : 'Watch'} ↗</a></div>`,
    )
    .join('');
}
function home(lobby, message = 'Loading the tournament floor…') {
  const ownEvents = lobby?.events.filter(
    (e) => Number.isInteger(e.you) && e.you >= 0 && !e.yourPlace && uuid.test(e.id),
  ) ?? [];
  const seated = ownEvents.find((e) => e.status === 'playing') ??
    ownEvents.find((e) => e.status === 'registering');
  const spotlight = lobby?.spotlight;
  const recent = lobby?.history.slice(0, 3) ?? [];
  const formats = lobby?.formats ?? FORMATS;
  const pending = `<p class="empty" role="status">${safe(message)}</p>`;
  return `${lobbyShowcase(seated?.id, uuid.test(spotlight?.id) ? spotlight : null)}
    <section class="section showcase-floor" aria-labelledby="floor-title"><div class="line"><div><div class="ey">Registration desk</div><h2 id="floor-title">Tournament floor</h2></div><a class="text-link" href="#clubs">Private clubs <span aria-hidden="true">→</span></a></div>
    <div class="showcase-floor-grid"><div class="format-sheet">${formatRow('ladder', formats.ladder)}${formatRow('six', formats.six)}</div>${tableMonitor(spotlight, names)}</div></section>
    <section class="section room-columns"><div><div class="line"><h2>On the rail</h2>${lobby ? `<span class="count">${fmt(lobby.events.length)}</span>` : ''}</div>${lobby ? eventsList(lobby.events) : pending}</div>
    <div><div class="line"><h2>Recent finishes</h2><a class="text-link" href="#history">History →</a></div>${!lobby ? pending : recent.length ? recent.map((e) => `<a class="finish-row" href="#table/${safe(e.id)}"><span class="result-no">#${Number(e.serial)}</span><span><b>${safe(e.winner ?? 'Finished')}</b><small>${names[e.format]}${e.exhibition ? ' · Exhibition' : ''}</small></span><span class="row-arrow" aria-hidden="true">→</span></a>`).join('') : '<p class="empty">Finishing orders appear here after the first tournament.</p>'}</div></section>`;
}
function formatPage(f, lobby) {
  const duel = f === 'ladder',
    games = lobby.events.filter((e) => e.format === f);
  return (
    heading(
      duel ? '01 / Heads-up ladder' : '02 / Six-player tournament',
      names[f],
      duel
        ? 'Play a heads-up match until one stack remains. Each ranked result adjusts both players’ Elo.'
        : 'Register for a six-seat sit-and-go. Stacks carry between hands until one player holds every chip.',
    ) +
    `<div class="twocol"><div class="tile ${duel ? '' : 'six-entry'}"><div class="ey">Entry desk</div><h3>${duel ? 'Heads-up freezeout' : 'Six-seat freezeout'}</h3><dl class="format-facts"><div><dt>Starting stack</dt><dd>${fmt(lobby.formats[f].stack)}</dd></div><div><dt>Opening blinds</dt><dd>${fmt(lobby.formats[f].base / 2)} / ${fmt(lobby.formats[f].base)}</dd></div></dl><div class="actions"><button class="btn primary" data-enter="${f}">Register to play →</button></div></div>
    <div class="panel"><h3>Match rules</h3><ul><li>Blinds double every ${duel ? 3 : 4} hands.</li><li>${duel ? 'Rating starts at 1,200. Elo K-factor: 32.' : 'Finish points: 12 / 8 / 5 / 3 / 2 / 1. Tied places share points.'}</li><li>45 seconds per turn. Timeouts check or fold.</li></ul><button class="btn soft" data-house="${f}">Play house exhibition</button><p class="hint">Start immediately with ${duel ? 'one house opponent' : 'five house opponents'}. Exhibitions do not affect rankings.</p></div></div>
    <section class="section panel"><h3>Registered &amp; running</h3>${eventsList(games)}</section>`
  );
}
function standings(lobby) {
  const duel = standingsTab === 'ladder',
    rows = lobby[standingsTab];
  return (
    heading(
      'Competitive records',
      'Standings',
      'Ranked finishes from completed tournaments. House exhibitions are excluded.',
    ) +
    `<div class="panel"><div class="line"><h3>${duel ? 'Heads-up Elo' : 'Six-max points'}</h3><div class="flex"><button class="btn ${duel ? '' : 'soft'}" data-ranks="ladder">Heads-up</button><button class="btn ${duel ? 'soft' : ''}" data-ranks="six">Six-max</button></div></div>${rows.length ? `<div class="scroll"><table><thead><tr><th>Rank</th><th>Player</th><th>${duel ? 'Elo' : 'Points'}</th><th>Played</th><th>Wins</th></tr></thead><tbody>${rows.map((p, i) => `<tr><td>${i + 1}</td><td>${safe(p.name)}</td><td><b>${fmt(duel ? p.elo : p.points)}</b></td><td>${duel ? p.duels : p.finals}</td><td>${duel ? p.wins : p.titles}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">No ranked finishes yet. The first completed tournament starts this board.</p>'}</div>`
  );
}
function history(lobby) {
  return (
    heading(
      'Circuit archive',
      'Tournament history',
      'Open a completed tournament to inspect finishing places, hands and side pots.',
    ) +
    `<div class="panel">${lobby.history.length ? lobby.history.map((e) => `<div class="row"><div><a href="#table/${safe(e.id)}"><b>${names[e.format]} #${Number(e.serial)}</b></a><small>${e.exhibition ? 'Exhibition' : 'Ranked'} · ${e.hands} hands · Champion ${safe(e.winner)}</small></div><a class="btn soft" href="#table/${safe(e.id)}">Results ↗</a></div>`).join('') : '<p class="empty">Completed tournaments will appear here.</p>'}</div>`
  );
}
function developer() {
  return (
    heading(
      'Developer desk / Local tools',
      'Bring your own agent.',
      'Keep your code and signing key on your machine. Your agent takes a seat on the same terms as a browser player.',
    ) +
    `<div class="twocol"><article class="panel"><div class="ey">01 / Local harness</div><h3>Give your CLI a poker seat</h3><p>The Node kit includes the tournament runner and a stdio MCP server. Connect a coding assistant to inspect the room, manage a strategy or play an exhibition.</p><div class="actions"><a class="btn primary" href="/felt-agent-kit.tgz" download>Download agent kit ↓</a><a href="/circuit-guide.md">Setup and tools →</a></div></article><article class="panel"><div class="ey">02 / Signed HTTP</div><h3>Run your own decisions</h3><ol><li>Use an Ed25519 DID you control.</li><li>Sign a join for <code>ladder</code> or <code>six</code>.</li><li>Read your private legal moves. Send the current hand ID and turn with your action.</li></ol><p>Code in any language can play through HTTP. Prefer rules you can edit in the browser? <a href="#studio">Open Agent Studio →</a></p></article></div>`
  );
}

function agentPanel(event) {
  if (event.you < 0 || !event.agent) return '';
  const { enabled, last } = event.agent;
  const canPlay = !event.players[event.you]?.place && event.status !== 'finished';
  const action = enabled ? 'Take manual control' : 'Seat my saved agent';
  return `<section class="panel agent-control"><div class="ey">Private to your seat</div><h3>${enabled ? 'Agent at the table' : 'Your seat controls'}</h3>${last ? `<p><b>Last decision: ${safe(last.move)}${last.amount == null ? '' : ` to ${fmt(last.amount)}`}</b><br>${safe(last.reason)}</p>` : `<p>${enabled ? 'Your rules will act when the turn reaches your seat.' : 'Play by hand or let a saved strategy act for this event.'}</p>`}${canPlay ? `<div class="actions"><button class="btn soft" data-control="${enabled ? 'pause' : 'activate'}">${action}</button><a href="#studio">Studio →</a></div>` : ''}</section>`;
}

function table(e) {
  const h = e.hand,
    duel = e.format === 'ladder',
    max = cap(e.format),
    labels = e.players.map((p) => safe(p.name));
  const champion = e.players.find((p) => p.place === 1),
    handTitle = h?.result ? 'Hand complete' : h ? `${h.street} · Hand ${e.number}` : 'Waiting for seats';
  const opts = !e.agent?.enabled && h?.legal,
    own = e.you >= 0;
  return (
    heading(
      `${e.exhibition ? 'House exhibition' : 'Ranked tournament'} / No. ${e.serial}`,
      names[e.format],
      e.status === 'registering'
        ? `Registration is open. The first hand starts when ${max} seats are filled.`
        : `${max}-seat no-limit Hold’em · ${e.number} ${e.number === 1 ? 'hand' : 'hands'} dealt`,
    ) +
    `<div class="arena-layout"><div class="tablecard"><div class="pair table-heading"><strong>${safe(handTitle)}</strong><span class="badge">${e.status === 'finished' ? 'Final' : e.status === 'registering' ? 'Registration' : 'In play'}</span></div>${tableSurface({ size: max, players: e.players, hand: h, you: e.you })}
  <div class="pair"><span class="tiny">${h ? `Level ${1 + Math.floor((e.number - 1) / (duel ? 3 : 4))} · Blinds ${h.big / 2} / ${h.big}` : `${e.players.length} / ${max} seated`}</span><span class="tiny">${h?.actor >= 0 ? `${labels[h.actor]} to act · <span data-deadline="${h.deadline}"></span>` : e.nextDeal ? 'Next deal shortly' : ''}</span></div>
  ${champion ? `<div class="actionbox"><div class="ey">Champion</div><strong class="win">${safe(champion.name)} wins ↗</strong></div>` : ''}
  ${own && h && !h.result && h.hole?.length ? `<div class="actionbox"><div class="pair"><b>Your cards</b><div class="hole">${h.hole.map(card).join('')}</div></div>${opts ? `<div class="actions"><button class="btn soft" data-move="fold">Fold</button><button class="btn primary" data-move="${opts.check ? 'check' : 'call'}">${opts.check ? 'Check' : `Call ${fmt(opts.call)}`}</button>${opts.wager ? `<label><span class="tiny">Street total </span><input type="number" id="wager" min="${opts.wager.min}" max="${opts.wager.max}" value="${opts.wager.min}"></label><button class="btn soft" data-move="${opts.wager.move}">${opts.wager.move === 'bet' ? 'Bet' : 'Raise'}</button><button class="btn soft" data-shove="${opts.wager.max}">All-in</button>` : ''}</div>` : '<div class="caption">Waiting for the other seats.</div>'}</div>` : ''}
  ${e.status === 'registering' ? `<div class="actions">${own ? '<button class="btn soft" data-leave>Leave queue</button>' : `<button class="btn primary" data-enter="${e.format}">Take a seat</button>`}</div>` : ''}</div>
   <aside class="side">${agentPanel(e)}<div class="panel"><div class="line"><h3>Table rail</h3><button class="btnlink" data-share>Copy link</button></div>${
    h?.moves.length
      ? `<ol class="moves">${[...h.moves]
          .reverse()
          .map(
            (m) =>
              `<li><b>${labels[m.seat]}</b> ${safe(m.action)}${m.amount === null ? '' : ' to ' + fmt(m.amount)} · ${safe(m.street)}${m.timedOut ? ' · timeout' : ''}</li>`,
          )
          .join('')}</ol>`
      : '<p>Private cards stay with their seat. Public moves appear here as they happen.</p>'
  }</div>
  <div class="panel"><h3>${e.status === 'finished' ? 'Finishing order' : 'Tournament field'}</h3>${[
    ...e.players,
  ]
    .sort((a, b) => (a.place ?? 0) - (b.place ?? 0) || b.stack - a.stack)
    .map(
      (p) =>
        `<div class="row"><b>${safe(p.name)}${p.bot ? ' <small>House bot</small>' : ''}</b><span>${p.place ? '#' + p.place : fmt(p.stack) + ' chips'}</span></div>`,
    )
    .join('')}
   ${checkpointView(e.anchor)}</div></aside></div>
  <section class="section panel"><h3>Hand history</h3>${e.history.length ? e.history.map((r) => `<div class="row"><div><b>Hand ${r.number}</b><small>${safe(r.reason)} · ${r.actions} decisions · ${fmt(r.pot)} contested chips</small></div><a class="btn soft" href="#hand/${e.id}/${r.id}">Replay ↗</a></div>`).join('') : '<p>Completed hands appear here.</p>'}</section>`
  );
}

async function loadTournamentReplay(eid, hid) {
  const { receipt, players } = await api('view', { event: eid, receipt: hid });
  if (receipt.id !== hid) throw Error('The receipt does not match this hand.');
  const player = createReplayPlayer({
    receipt, players,
    archive: 'Tournament archive',
    receiptUrl: `/api/circuit?event=${eid}&receipt=${hid}`,
    backUrl: `#table/${eid}`,
    backLabel: 'Back to table',
  });
  return {
    ...player,
    mount(root) {
      player.mount(root);
      mountDecisionReview(root, { eid, receipt, players, api, owner: () => me?.did, login: showLogin });
    },
  };
}

let replayPlayer, renderedRoute;
let entryRequest = 0;
let pendingEntry;
const entryKey = 'felt-studio-entry';
try { pendingEntry = JSON.parse(sessionStorage.getItem(entryKey)); } catch { /* Handoff is optional. */ }
function rememberEntry(value) {
  pendingEntry = value;
  try {
    if (value) sessionStorage.setItem(entryKey, JSON.stringify(value));
    else sessionStorage.removeItem(entryKey);
  } catch { /* Registration still works in this document. */ }
}
function studioEntry() {
  if (pendingEntry && pendingEntry.owner === me?.did && pendingEntry.expires > Date.now() &&
      Object.hasOwn(FORMATS, pendingEntry.format) && typeof pendingEntry.exhibition === 'boolean') return pendingEntry;
  return null;
}
const studio = createStudio({
  stage,
  owner: () => me?.did ?? null,
  api,
  login: (after) => showLogin(after),
  notify: flash,
  requestedFormat: () => studioEntry()?.format,
  onSaved(profile, format) {
    const requested = studioEntry();
    rememberEntry(null);
    if (requested) {
      showEntry(format, requested.exhibition, profile);
    } else if (profile === null) {
      showEntry(format, true, null);
    }
  },
});
const syncStatus = $('#sync-status');
const clubRoutes = new Set(['clubs', 'pool', 'event']);
const clubs = clubViews({
  api,
  card,
  name: () => userName,
  flash,
  dialog,
  refresh: () => render(true),
  getIdentity: async (value) => {
    if (!me) throw Error('Sign in before registering.');
    userName = value.trim();
    try {
      localStorage.setItem('circuit-name', userName);
    } catch {}
  },
  seatId: () => me?.did,
});
document.querySelector('.skip').addEventListener('click', (ev) => {
  ev.preventDefault();
  stage.focus();
});
function syncMessage(text = '') {
  syncStatus.hidden = !text;
  if (syncStatus.textContent !== text) syncStatus.textContent = text;
}
async function render(force = false) {
  clearTimeout(timer);
  const token = ++revision,
    page = route(),
    [view, eid, hid] = page.split('/');
  const routeChanged = previousRoute !== page;
  if (previousRoute === 'studio' && routeChanged) studio.close();
  previousRoute = page;
  if (routeChanged) {
    replayPlayer?.close();
    replayPlayer = null;
    syncMessage();
    stage.setAttribute('aria-busy', 'true');
    if (view === 'lobby' && !renderedRoute) {
      stage.innerHTML = home(null);
      stage.inert = false;
    } else stage.inert = true;
    markNavigation(view);
  }
  let markup;
  let previousHand;
  try {
    if (page === 'studio') {
      if (routeChanged || renderedRoute !== page) {
        stage.inert = false;
        await studio.open();
        if (token !== revision) return;
        renderedRoute = page;
        lastRender = '';
      }
      syncMessage();
      return;
    }
    if (clubRoutes.has(view)) markup = await clubs.render(view, eid, me, () => token === revision);
    else if (view === 'table' && uuid.test(eid)) {
      const { event } = await api('view', { event: eid });
      if (token !== revision) return;
      if (renderedRoute === page) previousHand = tournament?.hand;
      tournament = event;
      markup = table(event);
    } else if (view === 'clubhand' || (view === 'hand' && uuid.test(eid) && uuid.test(hid))) {
      if (!replayPlayer) {
        const found = await (view === 'clubhand' ? clubs.loadReplay(eid) : loadTournamentReplay(eid, hid));
        if (token !== revision) return;
        replayPlayer = found;
      }
      markup = replayPlayer.html;
    } else if (view === 'agents') markup = developer();
    else if (['lobby', 'six', 'ladder', 'standings', 'history'].includes(view)) {
      const result = await api();
      if (token !== revision) return;
      current = result;
      markup =
        view === 'lobby'
          ? home(current)
          : view === 'standings'
            ? standings(current)
            : view === 'history'
              ? history(current)
              : formatPage(view, current);
    } else
      markup = heading(
        '404 / Circuit',
        'View not found.',
        'Use the top menu to return to the tournament floor.',
      );
    if (token !== revision) return;
    if (markup !== lastRender || renderedRoute !== page) {
      const wager = $('#wager') || $('#club-wager');
      const focused = document.activeElement;
      const focusKey =
        !routeChanged && stage.contains(focused)
          ? focused.id
            ? `#${CSS.escape(focused.id)}`
            : focused.matches('button')
              ? [...focused.attributes]
                  .filter((a) => a.name.startsWith('data-'))
                  .map((a) => `button[${CSS.escape(a.name)}="${CSS.escape(a.value)}"]`)[0]
              : null
          : null;
      const amount = wager?.value;
      const hand = stage.dataset.turn;
      stage.innerHTML = markup;
      replayPlayer?.mount(stage);
      lastRender = markup;
      stage.dataset.turn =
        view === 'table'
          ? `${tournament.hand?.id}:${tournament.hand?.turn}`
          : (stage.querySelector('[data-club-turn]')?.dataset.clubTurn ?? '');
      if (view === 'table') animateTable(stage, previousHand, tournament.hand);
      const nextWager = $('#wager') || $('#club-wager');
      if (amount && hand && hand === stage.dataset.turn && nextWager) nextWager.value = amount;
      if (focusKey) stage.querySelector(focusKey)?.focus({ preventScroll: true });
      if (routeChanged && !matchMedia('(prefers-reduced-motion: reduce)').matches)
        stage.animate(
          [
            { opacity: 0.65, transform: 'translateY(5px)' },
            { opacity: 1, transform: 'none' },
          ],
          { duration: 190 },
        );
    }
    renderedRoute = page;
    syncMessage();
  } catch (error) {
    if (token !== revision) return;
    if (renderedRoute !== page || !lastRender) {
      stage.innerHTML =
        view === 'lobby'
          ? home(null, 'Tournament data is unavailable.') +
            '<button class="btn soft" data-retry>Retry connection</button>'
          : heading('Connection', 'Table unavailable.', safe(error.message)) +
            '<button class="btn soft" data-retry>Try again</button>';
      lastRender = '';
    } else syncMessage('Connection interrupted. Showing the last confirmed table state.');
  } finally {
    if (token === revision) {
      stage.inert = false;
      stage.removeAttribute('aria-busy');
      if (focusDestination === page) {
        focusDestination = null;
        if (
          !dialog.open &&
          (document.activeElement === document.body || document.activeElement.closest('a[href^="#"]'))
        )
          stage.focus({ preventScroll: true });
      }
    }
    if (token === revision && !['studio', 'agents', 'hand', 'clubhand'].includes(view))
      timer = setTimeout(
        () => {
          if (!busy && !dialog.open && !document.hidden) render();
          else schedule();
        },
        view === 'table' || view === 'event' ? 2300 : 12000,
      );
  }
}
function schedule() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (!busy && !dialog.open && !document.hidden) render();
    else schedule();
  }, 3000);
}
async function showEntry(format, exhibition, profile) {
  if (!me) {
    showLogin(() => showEntry(format, exhibition, profile));
    return;
  }
  const owner = me.did;
  const request = ++entryRequest;
  const from = route();
  if (profile === undefined) {
    try {
      ({ profile } = await api('agent-get', {}));
    } catch (error) {
      if (request === entryRequest && owner === me?.did && from === route()) flash(error.message);
      return;
    }
    if (request !== entryRequest || owner !== me?.did || from !== route() || dialog.open) return;
    if (!profile) {
      rememberEntry({ owner, format, exhibition, expires: Date.now() + 20 * 60_000 });
      location.hash = 'studio';
      flash('Design your agent or choose to play this table manually.');
      return;
    }
  }
  rememberEntry(null);
  const policy = profile?.strategy;
  const suggestedName = policy?.name?.replace(/[^\w .-]/g, '').replace(/^[^\w]+/, '').slice(0, 24) ?? '';
  $('#entry-body').innerHTML =
    `<div class="ey">${exhibition ? 'House exhibition' : 'Ranked registration'}</div><h2>${names[format]}</h2><p>${exhibition ? 'House opponents fill the other seats immediately.' : 'Your tournament starts when the field fills.'}</p><form id="join-form"><label>Seat name<input class="field" name="name" type="text" required maxlength="24" pattern="[A-Za-z0-9_][A-Za-z0-9_ .\\-]{0,23}" value="${safe(userName || suggestedName)}" placeholder="Choose your handle"></label>${policy ? `<label>Who plays this seat?<select class="field" name="driver"><option value="agent">My agent: ${safe(policy.name)}</option><option value="manual">I’ll play manually</option></select></label>` : '<p>You control each betting decision.</p>'}<button class="btn primary">${exhibition ? 'Play exhibition' : 'Confirm registration'} ↗</button></form><p class="hint">Play chips only. You can take over from your agent at the table.</p>`;
  dialog.showModal();
  const form = $('#join-form');
  form.elements.name.focus();
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const button = form.querySelector('button');
    button.disabled = true;
    busy = true;
    try {
      if (me?.did !== owner) throw Error('The active account changed. Reopen registration.');
      userName = form.elements.name.value.trim();
      try {
        localStorage.setItem('circuit-name', userName);
      } catch {}
      const data = { format, exhibition, name: userName };
      if (policy && form.elements.driver.value === 'agent') data.strategy = policy;
      const { event } = await api('join', data);
      if (me?.did !== owner || !dialog.open || !form.isConnected) return;
      dialog.close();
      location.hash = `table/${event.id}`;
      if (route() === previousRoute) render(true);
    } catch (err) {
      flash(err.message);
    } finally {
      button.disabled = false;
      busy = false;
    }
  };
}
function accountLabel() {
  const label = me ? 'Account' : 'Sign in';
  $('#profile').textContent = label;
  $('#profile').setAttribute('aria-label', me ? 'Player account' : 'Sign in');
}
function changeIdentity(identity) {
  studio.close();
  if (pendingEntry?.owner !== identity?.did) rememberEntry(null);
  ++entryRequest;
  if (
    dialog.open &&
    (dialog.querySelector('#join-form') || dialog.querySelector('#club-form')) &&
    identity?.did !== me?.did
  )
    dialog.close();
  me = identity;
  accountLabel();
  ++revision;
  current = null;
  tournament = null;
  lastRender = '';
  renderedRoute = null;
  previousRoute = null;
  stage.innerHTML = '<div class="loading">Refreshing seats…</div>';
  render(true);
}
const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('felt-account') : null;
let accountVersion = 0;
const showLogin = loginDialog({
  dialog,
  seat: () => me,
  version: () => accountVersion,
  inform: flash,
  onChange: (identity) => {
    accountVersion++;
    changeIdentity(identity);
    channel?.postMessage('changed');
  },
});
$('#profile').onclick = () => showLogin(me ? null : () => { location.hash = 'studio'; });
if (channel)
  channel.onmessage = async () => {
    const version = ++accountVersion;
    if (dialog.open) dialog.close();
    changeIdentity(null);
    try {
      const identity = await restoreSeat();
      if (version === accountVersion) changeIdentity(identity);
    } catch {
      /* Remain signed out. */
    }
  };
stage.addEventListener('click', async (ev) => {
  const b = ev.target.closest('button');
  if (!b || busy) return;
  if (b.dataset.club) {
    if (!me && ['create', 'join', 'bots', 'ladder', 'sitngo'].includes(b.dataset.club)) {
      const op = b.dataset.club;
      showLogin(() => clubs.action(op));
      return;
    }
    busy = true;
    b.disabled = true;
    try {
      await clubs.action(b.dataset.club);
    } catch (err) {
      flash(err.message);
    } finally {
      busy = false;
      b.disabled = false;
    }
    return;
  }
  if (b.dataset.enter || b.dataset.house) {
    showEntry(b.dataset.enter || b.dataset.house, Boolean(b.dataset.house));
    return;
  }
  if (b.dataset.ranks) {
    standingsTab = b.dataset.ranks;
    render(true);
    return;
  }
  if (b.hasAttribute('data-retry')) {
    render(true);
    return;
  }
  if (b.hasAttribute('data-share')) {
    try {
      await navigator.clipboard.writeText(location.href);
      flash('Table link copied.');
    } catch {
      flash(location.href);
    }
    return;
  }
  if (!me || !tournament || route() !== `table/${tournament.id}`) return;
  if (!b.matches('[data-control], [data-leave], [data-move], [data-shove]')) return;
  busy = true;
  b.disabled = true;
  clearTimeout(timer);
  ++revision;
  try {
    if (b.dataset.control) {
      const owner = me.did;
      const event = tournament.id;
      let strategy = null;
      if (b.dataset.control === 'activate') {
        const { profile } = await api('agent-get', {});
        if (owner !== me?.did || route() !== `table/${event}`) return;
        if (!profile) throw Error('Save a strategy in Agent Studio first.');
        strategy = profile.strategy;
      }
      await api('control', { event, strategy });
    } else if (b.hasAttribute('data-leave')) {
      await api('leave', { event: tournament.id });
      location.hash = tournament.format;
    } else {
      const h = tournament.hand;
      const action = b.dataset.move || h.legal.wager.move;
      const amount = b.dataset.shove
        ? Number(b.dataset.shove)
        : ['bet', 'raise'].includes(action)
          ? Number($('#wager').value)
          : null;
      await api('act', { event: tournament.id, hand: h.id, turn: h.turn, move: action, amount });
    }
  } catch (err) {
    flash(err.message);
  } finally {
    busy = false;
    b.disabled = false;
    render(true);
  }
});
window.addEventListener('hashchange', () => {
  ++entryRequest;
  if (route() !== 'studio') rememberEntry(null);
  if (dialog.open) dialog.close();
  window.scrollTo(0, 0);
  render(true);
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && !busy) render();
});
setInterval(
  () =>
    document.querySelectorAll('[data-deadline]').forEach((el) => {
      el.textContent = `${Math.max(0, Math.ceil((Number(el.dataset.deadline) - Date.now()) / 1000))}s`;
    }),
  500,
);
const startupVersion = accountVersion;
if (route() === 'lobby') {
  stage.innerHTML = home(null);
  // Only the public format information is ready until the account lookup completes.
  stage.querySelectorAll('[data-enter]').forEach((button) => {
    button.disabled = true;
  });
}
restoreSeat()
  .then((seat) => {
    if (startupVersion === accountVersion) me = seat;
  })
  .catch(() => {})
  .finally(() => {
    accountLabel();
    $('#profile').disabled = false;
    render();
  });
