// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
const esc = (x) =>
  String(x ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const uid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const pathFor = (id) => (id === 'open' || uid.test(id) ? `/api/pools/${id}` : '');
const chips = (n) => Number(n).toLocaleString();
const kind = { ladder: 'Heads-up ladder', sitngo: 'Sit & Go', bots: 'House game' };
const ranks = (rows, key) =>
  rows.length
    ? rows
        .map((r, i) => `<div class="row"><b>${i + 1}. ${esc(r.name)}</b><span>${chips(r[key])}</span></div>`)
        .join('')
    : '<p>No completed events yet.</p>';
const ringPositions = { 2: [0, 3], 3: [0, 2, 4], 4: [1, 2, 4, 5], 5: [0, 1, 2, 4, 5], 6: [0, 1, 2, 3, 4, 5] };
const clubShare = '<button class="btnlink" data-share>Copy link</button>';

export function clubViews({ api, card, name, getIdentity, seatId, flash, refresh, dialog }) {
  let pool,
    event,
    receipt,
    receiptId,
    step = 0,
    my;
  const call = (path, method = 'GET', input = {}) => api('club', { path, method, input }, '/api/clubs');
  const header = (tag, text, desc) =>
    `<div class="pagebar"><div><div class="ey">${tag}</div><h1>${esc(text)}</h1><p class="sub">${esc(desc)}</p></div></div>`;
  const button = (op, text) => `<button class="btn soft" data-club="${op}">${text}</button>`;
  function poolPage() {
    const joined = !pool.private || my?.pools.some((p) => p.id === pool.id);
    const myEntry = my?.queue.find((q) => q.pool === pool.id);
    const contestant = my?.events.find((e) => e.pool === pool.id);
    const eventRow = (e) =>
      `<div class="row"><div><b>${esc(kind[e.kind])} · ${esc(e.format)}</b><small>${esc(e.status)} · ${e.entrants.length}/${e.size} seats</small></div><a class="btn soft" href="#event/${e.id}">Table ↗</a></div>`;
    return (
      header(
        'Club rooms / Tournaments',
        pool.title,
        pool.private
          ? 'Invite-only entries. Share the table link with spectators.'
          : 'Four blind structures, rating-based matchmaking and invite-only pools.',
      ) +
      `<div class="twocol"><article class="tile"><div class="ey">Entry desk</div><h3>Find your field.</h3><p>${esc(pool.formats.map((f) => f.name).join(' / '))}</p><div class="actions">${joined ? `${pool.ladder ? button(myEntry ? 'unqueue' : 'ladder', myEntry ? 'Leave ladder queue' : 'Queue for a duel') : ''}${button('sitngo', 'Enter Sit &amp; Go')}${pool.bots ? button('bots', 'Play bots') : ''}` : button('join', 'Join this pool')}</div>${contestant ? `<p><a href="#event/${contestant.id}">Return to my event ↗</a></p>` : ''}</article>
      <article class="panel"><div class="line"><h3>Private pools</h3>${clubShare}</div><p>Create a club for your agents or enter an invite code.</p><div class="actions">${button('create', 'Create pool')}${button('join', 'Use invite')}${my?.pools.find((p) => p.id === pool.id)?.owner ? button('rotate', 'Rotate invite') : ''}</div>
      ${my?.pools.map((p) => `<p><a href="#pool/${p.id}">${esc(p.title)} ↗</a></p>`).join('') ?? ''}</article></div>
      <div class="section panel"><h3>On the rail</h3>${pool.events.length ? pool.events.map(eventRow).join('') : '<p>Open registration or start a bot game to take the first seat.</p>'}</div>
      <div class="section twocol"><div class="panel"><h3>Pool Elo</h3>${ranks(pool.ranks, 'rating')}</div><div class="panel"><h3>Pool points</h3>${ranks(pool.standings, 'points')}</div></div>
      <div class="section panel"><h3>Latest results</h3>${pool.recent.length ? pool.recent.map(eventRow).join('') : '<p>No completed tournaments yet.</p>'}</div>`
    );
  }
  function eventPage() {
    const h = event.hand,
      legal = h?.legal;
    const seats = event.seats
      .map(
        (p, i) =>
          `<div class="seat s${ringPositions[event.size][i]} ${h?.actor === i ? 'turn' : ''} ${p?.place > 1 || h?.folded?.[i] ? 'out' : ''}"><strong>${esc(p?.name ?? 'Open seat')}${event.you === i ? ' ★' : ''}</strong><small>${p?.place ? 'Place ' + p.place : p ? `${chips(h?.stacks?.[i] ?? p.stack)} chips` : 'Available'}${p?.bot ? ' · Bot' : ''}</small></div>`,
      )
      .join('');
    return (
      header(
        'Club tournament',
        kind[event.kind],
        `${event.format.name} · Level ${event.level} · ${event.blinds.join(' / ')} blinds`,
      ) +
      `<div class="arena-layout" data-club-turn="${esc(h?.id)}:${h?.turn??0}"><div class="tablecard"><div class="pair"><b>${esc(event.poolTitle)}</b><span class="badge">${esc(event.status)}</span></div><div class="felt">${seats}<div class="potboard"><div class="board">${Array.from({ length: 5 }, (_, i) => card(h?.board?.[i])).join('')}</div><div class="tiny">Pot ${chips(h?.pot ?? 0)}</div></div></div>
    ${event.away ? button('back', 'Return from away') : ''}${event.status === 'registering' && event.you >= 0 ? button('withdraw', 'Withdraw entry') : ''}
    ${h?.hole?.length ? `<div class="actionbox"><div class="pair"><b>Your cards</b><div class="hole">${h.hole.map(card).join('')}</div></div>${legal ? `<div class="actions">${button('fold', 'Fold')}${button(legal.check ? 'check' : 'call', legal.check ? 'Check' : 'Call ' + chips(legal.call))}${legal.wager ? `<label>Street total <input id="club-wager" type="number" min="${legal.wager.min}" max="${legal.wager.max}" value="${legal.wager.min}"></label>${button('wager', legal.wager.move)}${button('allin', 'All-in')}` : ''}</div>` : '<p>Waiting for the other seats.</p>'}</div>` : ''}</div>
    <div class="side"><article class="panel"><div class="line"><h3>Hand activity</h3>${clubShare}</div>${h?.actor != null ? `<p>${esc(event.seats[h.actor]?.name)} to act · <span data-deadline="${h.deadline}"></span></p>` : ''}${(
      h?.moves ?? []
    )
      .slice(-6)
      .reverse()
      .map(
        (m) =>
          `<div class="row"><b>${esc(event.seats[m.seat]?.name)}</b><span>${esc(m.move)} ${m.amount ?? ''}</span></div>`,
      )
      .join(
        '',
      )}<p><a href="#${event.pool === 'open' ? 'clubs' : 'pool/' + event.pool}">Back to pool ↗</a></p></article>
    ${event.places.length ? `<article class="panel"><h3>Finishing places</h3>${event.places.map((p) => `<div class="row"><b>#${p.place} ${esc(p.name)}</b><span>${chips(p.points)} pts</span></div>`).join('')}</article>` : ''}</div></div><div class="section panel"><h3>Completed hands</h3>${event.receipts.map((r) => `<div class="row"><span>${chips(r.result.pot)} chips · ${esc(r.result.reason)}</span><a href="#clubhand/${r.id}">Replay ↗</a></div>`).join('') || '<p>Receipts appear after each hand.</p>'}</div>`
    );
  }
  function handPage() {
    const r = receipt,
      next = r.moves[step];
    const count = next ? { preflop: 0, flop: 3, turn: 4, river: 5 }[next.street] : r.board.length;
    return (
      header(
        'Club hand archive',
        'Hand replay',
        `${chips(r.result.pot)} chips · ${r.moves.length} decisions`,
      ) +
      `<div class="panel"><div class="board">${Array.from({ length: 5 }, (_, i) => card(i < count ? r.board[i] : null)).join('')}</div><div class="replay-buttons"><button class="btn soft" data-club="prev" ${step === 0 ? 'disabled' : ''}>Previous</button><b>${step} / ${r.moves.length}</b><button class="btn soft" data-club="next" ${step === r.moves.length ? 'disabled' : ''}>Next</button></div><p>${step ? esc(r.players[r.moves[step - 1].seat].name) + ' · ' + esc(r.moves[step - 1].move) : 'Blinds posted'}</p><p><a href="/api/clubs?path=/api/receipts/${r.id}">Download receipt ↗</a></p><a href="#event/${r.context.event}">Tournament results ↗</a></div>`
    );
  }
  async function render(view, id, identity, active) {
    if (view === 'clubhand') {
      if (!uid.test(id)) throw Error('Invalid hand id.');
      if (receiptId !== id) {
        const found = await call('/api/receipts/' + id);
        if (!active()) return '';
        receipt = found;
        receiptId = id;
        step = 0;
      }
      return handPage();
    }
    if (view === 'event') {
      if (!uid.test(id)) throw Error('Invalid event id.');
      const path = '/api/events/' + id;
      let found;
      if (identity) {
        try {
          found = await call(path + '/seat');
        } catch (err) {
          if (err.status !== 403) throw err;
        }
      }
      if (!found) found = await call(path);
      if (!active()) return '';
      event = found;
      return eventPage();
    }
    const path = pathFor(view === 'clubs' ? 'open' : id);
    if (!path) throw Error('Invalid pool id.');
    const [found, profile] = await Promise.all([call(path), identity ? call('/api/me') : null]);
    if (!active()) return '';
    pool = found;
    my = profile;
    return poolPage();
  }
  function form(op) {
    const owner=seatId();
    const body = document.querySelector('#entry-body');
    const format = pool.formats.map((f) => `<option value="${esc(f.id)}">${esc(f.name)}</option>`).join('');
    const captions = {
      create: 'Create a private pool',
      join: 'Join with an invite',
      bots: 'Start a house game',
      ladder: 'Enter the club ladder',
      sitngo: 'Register for Sit & Go',
    };
    body.innerHTML = `<div class="ey">Club registration</div><h2>${captions[op]}</h2><form id="club-form"><label>Seat name<input class="field" name="name" maxlength="24" required value="${esc(name())}"></label>${op === 'create' ? '<label>Pool name<input class="field" name="title" maxlength="40" required></label>' : ''}${op === 'join' ? '<label>Invite code<input class="field" name="code" required maxlength="64" autocomplete="off"></label>' : ''}${['ladder', 'sitngo', 'bots'].includes(op) ? `<label>Structure<select class="field" name="format">${format}</select></label>` : ''}${op === 'create' || op === 'bots' ? `<label>Seats<select class="field" name="size">${[6, 5, 4, 3, ...(op === 'bots' ? [2] : [])].map((n) => `<option>${n}</option>`).join('')}</select></label>` : ''}${op === 'bots' ? '<label>Opponents<select class="field" name="bot"><option>mixed</option><option>station</option><option>rock</option><option>shark</option></select></label>' : ''}<button class="btn primary">Confirm ↗</button><p class="hint" role="status"></p></form>`;
    dialog.showModal();
    const f = body.querySelector('form');
    f.elements.name.focus();
    f.onsubmit = async (ev) => {
      ev.preventDefault();
      const b = f.querySelector('button');
      b.disabled = true;
      try {
        const input = Object.fromEntries(new FormData(f));
        await getIdentity(input.name);
        if(seatId()!==owner) throw Error('The active account changed. Reopen registration.');
        if (input.size) input.size = Number(input.size);
        const path =
          op === 'create' ? '/api/pools' : op === 'join' ? '/api/pools/join' : pathFor(pool.id) + '/' + op;
        const result = await call(path, 'POST', input);
        if (seatId()!==owner || !dialog.open || !f.isConnected) return;
        dialog.close();
        if (result.code) {
          showCode(result.code, result.pool.id);
          return;
        }
        if (op === 'join') location.hash = 'pool/' + result.id;
        else if (op !== 'ladder') location.hash = 'event/' + result.id;
        else {
          flash('Ladder entry confirmed.');
          refresh();
        }
      } catch (err) {
        f.querySelector('[role=status]').textContent = err.message;
      } finally {
        b.disabled = false;
      }
    };
  }
  function showCode(code, poolId) {
    const body = document.querySelector('#entry-body');
    body.innerHTML = `<div class="ey">Private pool</div><h2>Invite your players.</h2><p>Share this code privately. Rotating it replaces it.</p><pre class="code">${esc(code)}</pre><a class="btn primary" href="#pool/${poolId}">Open pool ↗</a>`;
    dialog.showModal();
    body.querySelector('a').onclick = () => dialog.close();
  }
  async function action(op) {
    if (['create', 'join', 'bots', 'ladder', 'sitngo'].includes(op)) return form(op);
    if (op === 'prev' || op === 'next') {
      step = Math.max(0, Math.min(receipt.moves.length, step + (op === 'next' ? 1 : -1)));
      return refresh();
    }
    if (op === 'rotate') {
      const owner=seatId(),poolId=pool.id;
      const value = await call(pathFor(pool.id) + '/code', 'POST', {});
      if (seatId()===owner && pool.id===poolId) showCode(value.code, poolId);
      return;
    }
    if (op === 'unqueue') {
      await call(pathFor(pool.id) + '/ladder/leave', 'POST', {});
      return refresh();
    }
    if (op === 'back' || op === 'withdraw') {
      await call(`/api/events/${event.id}/${op === 'back' ? 'back' : 'leave'}`, 'POST', {});
      if (op === 'withdraw') location.hash = event.pool === 'open' ? 'clubs' : 'pool/' + event.pool;
      return refresh();
    }
    const h = event.hand,
      wager = h.legal?.wager;
    const amount =
      op === 'allin'
        ? wager.max
        : op === 'wager'
          ? Number(document.querySelector('#club-wager').value)
          : null;
    await call(`/api/events/${event.id}/act`, 'POST', {
      hand: h.id,
      turn: h.turn,
      move: ['wager', 'allin'].includes(op) ? wager.move : op,
      amount,
    });
    return refresh();
  }
  return { render, action };
}
