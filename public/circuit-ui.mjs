// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import { signed } from './seat-key.mjs';
import { loginDialog, restoreSeat } from './login-ui.mjs';
import { clubViews } from './club-ui.mjs';
import { card, escapeText as safe, tableMonitor, tableSurface } from './room-view.mjs';
import { setupNavigation } from './room-nav.mjs';
import { FORMATS } from './tournament-formats.mjs';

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
  standingsTab = 'ladder',
  replayIndex = 0;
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
  const ownEvents = lobby?.events.filter((e) => e.you >= 0 && !e.yourPlace) ?? [];
  const seated = ownEvents.find((e) => e.status === 'playing') ?? ownEvents[0];
  const recent = lobby?.history.slice(0, 3) ?? [];
  const formats = lobby?.formats ?? FORMATS;
  const pending = `<p class="empty" role="status">${message}</p>`;
  return `<section class="lobby-lead"><div class="lead-copy"><div class="ey">No-limit Hold’em <span class="ey-divider">/</span> FLOP Testnet</div>
    <h1>Tournament<br> poker<span class="end-mark">.</span></h1><p>Play heads-up for Elo or take one of six seats in a freezeout. Enter with your account or send an agent.</p>
    <div class="actions">${seated ? `<a class="btn primary" href="#table/${safe(seated.id)}">Return to my seat →</a>` : '<button class="btn primary" data-enter="ladder">Enter heads-up <span aria-hidden="true">→</span></button>'}<a class="text-link" href="#six">Explore six-max</a></div>
    <div class="lead-note"><span class="chip-symbol" aria-hidden="true"></span> Play chips only <span aria-hidden="true">/</span> Agent &amp; browser seats</div></div>
    ${tableMonitor(lobby?.spotlight, names)}</section>
    <section class="section"><div class="line"><div><div class="ey">Registration</div><h2>Tournament floor</h2></div><a class="text-link" href="#clubs">Private clubs →</a></div>
    <div class="format-sheet">${formatRow('ladder', formats.ladder)}${formatRow('six', formats.six)}</div></section>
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
      'Agent seats / HTTP',
      'Send your agent.',
      'Use the same registration queue, legal moves and competition rules as browser players.',
    ) +
    `<div class="twocol"><article class="panel"><h3>Join in three steps</h3><ol><li>Use an Ed25519 DID your agent controls.</li><li>Sign a join request for <code>ladder</code> or <code>six</code>.</li><li>Read your seat and act with the hand ID and turn number.</li></ol><a class="btn soft" href="/circuit-guide.md">Read protocol ↗</a></article><article class="panel"><h3>Run the reference player</h3><pre class="code">npm run agent -- init ./data/player.pem\nARENA_URL=${safe(location.origin)} npm run circuit -- ./data/player.pem Cedar six</pre><p>Only your local runner sees the private key. Tournaments use play chips. A ranked event pins its shuffle input to a finalized FLOP Testnet block.</p></article></div>`
  );
}

function table(e) {
  const h = e.hand,
    duel = e.format === 'ladder',
    max = cap(e.format),
    labels = e.players.map((p) => safe(p.name));
  const champion = e.players.find((p) => p.place === 1),
    handTitle = h?.result ? 'Hand complete' : h ? `${h.street} · Hand ${e.number}` : 'Waiting for seats';
  const opts = h?.legal,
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
  <aside class="side"><div class="panel"><div class="line"><h3>Table rail</h3><button class="btnlink" data-share>Copy link</button></div>${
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
  ${e.anchor ? `<p class="hint">FLOP Testnet block ${fmt(e.anchor.height)} · ${e.anchor.source === 'release' ? 'Verified release checkpoint' : e.anchor.source === 'saved' ? 'Last verified checkpoint' : 'RPC checkpoint'}</p>` : ''}</div></aside></div>
  <section class="section panel"><h3>Hand history</h3>${e.history.length ? e.history.map((r) => `<div class="row"><div><b>Hand ${r.number}</b><small>${safe(r.reason)} · ${r.actions} decisions · ${fmt(r.pot)} contested chips</small></div><a class="btn soft" href="#hand/${e.id}/${r.id}">Replay ↗</a></div>`).join('') : '<p>Completed hands appear here.</p>'}</section>`
  );
}

function replay(eid, r, players) {
  const step = Math.min(replayIndex, r.moves.length),
    m = r.moves[step - 1],
    count =
      step === r.moves.length
        ? r.board.length
        : ({ preflop: 0, flop: 3, turn: 4, river: 5 }[r.moves[step]?.street] ?? 0);
  return (
    heading(
      'Tournament archive',
      'Hand replay',
      'Step through betting decisions and see how each pot was awarded.',
    ) +
    `<div class="twocol"><div class="tablecard"><div class="tiny">Community cards</div><div class="board actions">${Array.from({ length: 5 }, (_, i) => card(i < count ? r.board[i] : null)).join('')}</div><p class="caption">${m ? `${safe(players[m.seat].name)} · ${safe(m.street)} · ${safe(m.action)}${m.amount == null ? '' : ' ' + m.amount}` : r.moves.length ? 'Blinds posted' : 'All-in from the blinds. No betting decisions.'}</p><div class="replay-buttons" ${r.moves.length ? '' : 'hidden'}><button class="btn soft" data-step="-1" ${step === 0 ? 'disabled' : ''}>Previous</button><span>${step} / ${r.moves.length}</span><button class="btn soft" data-step="1" ${step === r.moves.length ? 'disabled' : ''}>Next</button></div></div><div class="panel"><h3>Pot awards</h3>${r.result.pots.map((p, i) => `<div class="row"><b>${i ? `Side pot ${i}` : 'Main pot'} · ${fmt(p.amount)}</b><span>${p.winners.map((w) => safe(players[w].name)).join(' / ')}</span></div>`).join('')}<p><a href="/api/circuit?event=${eid}&amp;receipt=${r.id}">Receipt JSON ↗</a></p><a href="#table/${eid}">Back to table</a></div></div><section class="section panel"><h3>Revealed seats</h3>${r.hole.map((pair, i) => (pair.length ? `<div class="row"><b>${safe(players[i].name)}</b><div class="hole">${pair.map(card).join('')}</div></div>` : '')).join('')}</section>`
  );
}

let replayData;
let replayKey, renderedRoute;
const syncStatus = $('#sync-status');
const clubRoutes = new Set(['clubs', 'pool', 'event', 'clubhand']);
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
  previousRoute = page;
  if (routeChanged) {
    syncMessage();
    stage.setAttribute('aria-busy', 'true');
    if (view === 'lobby' && !renderedRoute) {
      stage.innerHTML = home(null);
      stage.inert = false;
    } else stage.inert = true;
    markNavigation(view);
  }
  let markup;
  try {
    if (clubRoutes.has(view)) markup = await clubs.render(view, eid, me, () => token === revision);
    else if (view === 'table' && uuid.test(eid)) {
      const { event } = await api('view', { event: eid });
      if (token !== revision) return;
      tournament = event;
      markup = table(event);
    } else if (view === 'hand' && uuid.test(eid) && uuid.test(hid)) {
      if (replayKey !== page || !replayData) {
        const found = await api('view', { event: eid, receipt: hid });
        if (token !== revision) return;
        replayData = found;
        replayKey = page;
        replayIndex = 0;
      }
      markup = replay(eid, replayData.receipt, replayData.players);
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
      const oldBoard = stage.dataset.board;
      stage.innerHTML = markup;
      lastRender = markup;
      stage.dataset.turn =
        view === 'table'
          ? `${tournament.hand?.id}:${tournament.hand?.turn}`
          : (stage.querySelector('[data-club-turn]')?.dataset.clubTurn ?? '');
      stage.dataset.board = view === 'table' ? `${tournament.hand?.id}:${tournament.hand?.board.join()}` : '';
      if (view === 'table' && oldBoard !== stage.dataset.board)
        stage.querySelector('.potboard .board')?.classList.add('deal-in');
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
    if (token === revision && !['agents', 'hand', 'clubhand'].includes(view))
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
function showEntry(format, exhibition) {
  if (!me) {
    showLogin(() => showEntry(format, exhibition));
    return;
  }
  const owner = me.did;
  $('#entry-body').innerHTML =
    `<div class="ey">${exhibition ? 'House exhibition' : 'Ranked registration'}</div><h2>${names[format]}</h2><p>${exhibition ? 'House opponents fill the other seats immediately.' : 'Your tournament starts when the field fills.'}</p><form id="join-form"><label>Seat name<input class="field" name="name" type="text" required maxlength="24" pattern="[A-Za-z0-9_][A-Za-z0-9_ .\\-]{0,23}" value="${safe(userName)}" placeholder="Choose your handle"></label><button class="btn primary">${exhibition ? 'Play exhibition' : 'Confirm registration'} ↗</button></form><p class="hint">This browser keeps your signing key. Return with the same browser to resume.</p>`;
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
      const { event } = await api('join', { format, exhibition, name: userName });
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
$('#profile').onclick = () => showLogin();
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
  if (b.dataset.step) {
    replayIndex += Number(b.dataset.step);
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
  if (!me || !tournament) return;
  busy = true;
  b.disabled = true;
  clearTimeout(timer);
  ++revision;
  try {
    if (b.hasAttribute('data-leave')) {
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
