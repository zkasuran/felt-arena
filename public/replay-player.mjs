// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import { card, escapeText as esc } from './room-view.mjs';
import { checkpointView } from './checkpoint-view.mjs';

const chips = (amount) => Number(amount).toLocaleString();
const streets = ['preflop', 'flop', 'turn', 'river'];
const boardSizes = [0, 3, 4, 5];
const title = (text) => text[0].toUpperCase() + text.slice(1);
const verbs = { bet: 'bets', raise: 'raises', fold: 'folds', check: 'checks', call: 'calls' };

function contestedPots(result, players) {
  if (!result.pots) {
    // The original heads-up receipt represents a split with winner: null.
    const winners = result.winner === null ? players.map((_, seat) => seat) : [result.winner];
    return [{ amount: result.pot, winners }];
  }
  // Club tiers include uncalled chips at the top. Circuit pots already exclude returns.
  let remaining = result.pot ?? result.pots.reduce((sum, pot) => sum + pot.amount, 0);
  return result.pots.flatMap((pot) => {
    const amount = Math.min(pot.amount, remaining);
    remaining -= amount;
    return amount ? [{ amount, winners: pot.winners }] : [];
  });
}

function decision(move, name) {
  const action = move.action ?? move.move;
  const amount = move.amount == null ? '' : `${action === 'raise' ? ' to' : ''} ${chips(move.amount)}`;
  const automatic = move.auto ?? (move.timedOut || move.timeout ? 'timeout' : null);
  return `${name(move.seat)} ${verbs[action] ?? action}${amount}${automatic ? ` (${automatic})` : ''}.`;
}

export function createReplayPlayer({ receipt, players = receipt.players, archive, receiptUrl, backUrl, backLabel }) {
  const { board, moves, result } = receipt;
  const last = moves.length;
  const seatName = (seat) => players[seat]?.name ?? `Seat ${seat + 1}`;
  const pots = contestedPots(result, players);
  const potSize = pots.reduce((sum, pot) => sum + pot.amount, 0);
  const winners = [...new Set(pots.flatMap((pot) => pot.winners))].map(seatName);
  const winnerText = winners.length === 1 ? `${winners[0]} wins` :
    pots.length === 1 ? `Split pot: ${winners.join(' / ')}` : `Pot winners: ${winners.join(' / ')}`;
  const number = receipt.number ?? receipt.context?.number;
  const total = `${last} ${last === 1 ? 'decision' : 'decisions'}`;
  const html = `<header class="pagebar replay-heading"><div class="ey">${esc(archive)} / Replay room</div>
    <h1>Hand replay</h1><p class="sub">Watch the deal unfold or scrub to a decision.</p></header>
    <section class="replay" aria-label="Hand replay player"><div class="replay-screen">
      <div class="replay-film"><div class="replay-slate"><span>Felt Circuit · Hand film</span><span>${Number.isSafeInteger(number) ? `Hand ${number}` : 'Archive'} / ${total}</span></div>
        <ol class="replay-streets" aria-label="Betting streets">${streets.map((street) => `<li>${title(street)}</li>`).join('')}</ol>
        <div class="replay-scene"><h2 data-stage></h2><div class="replay-board board" role="group" aria-label="Community cards">${'<span></span>'.repeat(5)}</div></div>
      </div><div class="replay-console">
        <div class="replay-caption" role="status" aria-atomic="true"><small data-cue></small><strong data-decision></strong><span data-outcome hidden>${esc(winnerText)}</span></div>
        ${last ? `<div class="replay-transport"><label for="replay-position">Decision timeline</label><span data-position></span>
          <input id="replay-position" type="range" min="0" max="${last}" value="0" step="1">
          <div class="replay-buttons"><button type="button" class="btn primary" data-play>Play</button>
          <button type="button" class="btn soft" data-prev>Previous</button><button type="button" class="btn soft" data-next>Next</button></div></div>` : ''}
      </div></div>
      <aside class="replay-notes" aria-label="Hand record"><div class="replay-pot"><small>Final pot</small><strong>${chips(potSize)} <span>chips</span></strong></div>
        <h3>Pot awards</h3><p class="replay-pending">Winners appear at the finish.</p>
        <div data-awards hidden>${pots.map((pot, i) => `<div class="replay-award"><small>${i ? `Side pot ${i}` : 'Main pot'} · ${chips(pot.amount)}</small><b>${pot.winners.map((w) => esc(seatName(w))).join(' / ')}</b></div>`).join('')}</div>
        <details class="replay-pockets" hidden><summary>Cards in the receipt</summary>${receipt.hole.map((pair, seat) => pair?.length ? `<div class="replay-seat"><b>${esc(seatName(seat))}</b><div class="hole">${pair.map(card).join('')}</div></div>` : '').join('')}</details>
         <div class="replay-links"><a href="${esc(receiptUrl)}">Receipt JSON ↗</a><a href="${esc(backUrl)}">${esc(backLabel)} →</a></div>${checkpointView(receipt.anchor)}
      </aside></section>`;

  let dispose;
  function close() {
    dispose?.();
    dispose = null;
  }
  function mount(container) {
    close();
    const root = container.querySelector('.replay');
    const get = (selector) => root.querySelector(selector);
    const range = get('input[type="range"]');
    const play = get('[data-play]');
    const slots = [...get('.replay-board').children];
    const markers = [...get('.replay-streets').children];
    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    let step = 0;
    let visible = -1;
    let timer = null;

    function draw() {
      const finished = step === last;
      const move = moves[step - 1];
      // The NEXT decision's street is the board after this action. At settlement
      // the receipt itself gives the runout, which can be empty after a preflop fold.
      const count = finished ? board.length : boardSizes[streets.indexOf(moves[step].street)];
      const street = boardSizes.indexOf(count);
      const stage = finished ? (result.reason === 'showdown' ? 'Showdown' : 'Hand complete') : title(streets[street]);
      const cue = move ? `Decision ${step} of ${last} · ${title(move.street)}` : 'Opening · Blinds posted';
      get('[data-stage]').textContent = stage;
      get('[data-cue]').textContent = cue;
      get('[data-decision]').textContent = move ? decision(move, seatName) :
        last ? 'Blinds posted. The action is open.' : 'All-in from the blinds. No betting decisions.';
      if (visible !== count) {
        slots.forEach((slot, i) => {
          if (visible < 0 || (i < visible) !== (i < count)) {
            slot.innerHTML = card(i < count ? board[i] : null);
            if (visible >= 0 && i >= visible && i < count && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
              slot.firstElementChild.animate([{ transform: 'rotateY(-70deg) translateY(-8px)', opacity: 0.2 },
                { transform: 'none', opacity: 1 }], { duration: 320, delay: (i - visible) * 65, fill: 'backwards' });
            }
          }
        });
        markers.forEach((marker, i) => {
          if (street === i) marker.setAttribute('aria-current', 'step');
          else marker.removeAttribute('aria-current');
          marker.classList.toggle('dealt', i < street);
        });
        visible = count;
      }
      get('[data-outcome]').hidden = !finished;
      get('[data-awards]').hidden = !finished;
      get('.replay-pockets').hidden = !finished;
      get('.replay-pending').hidden = finished;
      if (!range) return;
      range.value = String(step);
      range.setAttribute('aria-valuetext', `${cue}${finished ? ', hand complete' : ''}`);
      get('[data-position]').textContent = `${step} / ${last}`;
      get('[data-prev]').setAttribute('aria-disabled', String(step === 0));
      get('[data-next]').setAttribute('aria-disabled', String(finished));
      play.textContent = timer !== null ? 'Pause' : finished ? 'Play again' : 'Play';
    }

    function pause() {
      clearTimeout(timer);
      timer = null;
      if (play) play.textContent = step === last ? 'Play again' : 'Play';
    }
    function seek(value) {
      pause();
      step = Math.max(0, Math.min(last, value));
      draw();
    }
    function advance() {
      timer = null;
      if (!root.isConnected || document.hidden || step >= last) return pause();
      step++;
      if (step < last) timer = setTimeout(advance, 1800);
      draw();
    }
    dispose = () => { pause(); listeners.abort(); };
    draw();
    if (!range) return;
    play.addEventListener('click', () => {
      if (timer !== null || document.hidden) return pause();
      if (step === last) step = 0;
      timer = setTimeout(advance, 1800);
      draw();
    }, options);
    get('[data-prev]').addEventListener('click', () => { if (step > 0) seek(step - 1); }, options);
    get('[data-next]').addEventListener('click', () => { if (step < last) seek(step + 1); }, options);
    range.addEventListener('input', () => seek(range.valueAsNumber), options);
    document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); }, options);
    window.addEventListener('pagehide', pause, options);
  }
  return { html, mount, close };
}
