// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
export const escapeText = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char],
  );
const amount = (n) => Number(n).toLocaleString();
const suits = { h: ['♥', 'hearts'], d: ['♦', 'diamonds'], c: ['♣', 'clubs'], s: ['♠', 'spades'] };
const positions = { 2: [0, 3], 3: [0, 2, 4], 4: [1, 2, 4, 5], 5: [0, 1, 2, 4, 5], 6: [0, 1, 2, 3, 4, 5] };

function seatStatus(player, hand, index, stack) {
  if (!player) return 'Available';
  if (player.place) return player.place === 1 ? 'Winner' : `Place ${player.place}`;
  if (hand?.folded?.[index]) return 'Folded';
  if (index === hand?.actor) return 'To act';
  if (stack === 0 && hand) return 'All-in';
  return player.bot ? 'Bot' : 'Seated';
}

export function card(value) {
  if (typeof value !== 'string' || !/^[2-9TJQKA][hdcs]$/.test(value)) {
    return '<span class="card back" role="img" aria-label="Unrevealed card"></span>';
  }
  const [rank, suit] = value;
  const face = rank === 'T' ? '10' : rank;
  const [pip, label] = suits[suit];
  return `<span class="card${'hd'.includes(suit) ? ' red' : ''}" role="img" aria-label="${face} of ${label}"><b>${face}</b><i>${pip}</i></span>`;
}

export function tableSurface({ size, players, hand, you = -1, compact = false }) {
  const seats = positions[size]
    .map((position, index) => {
      const player = players[index];
      const active = index === hand?.actor;
      const place = player?.place;
      const count = hand?.stacks?.[index] ?? player?.stack;
      const state = seatStatus(player, hand, index, count);
      const stake = hand?.bets?.[index];
      const hasStack = player && Number.isFinite(count) && !place;
      const meta = hasStack
        ? `<span class="stack-amount" aria-label="${amount(count)} chips">${amount(count)}</span>${state === 'Seated' ? '' : `<span class="seat-state">${state}</span>`}`
        : `<span class="seat-state">${state}</span>`;
      return `<div data-seat-index="${index}" class="seat s${position}${active ? ' turn' : ''}${player ? '' : ' vacant'}${place === 1 ? ' won' : ''}${place > 1 || state === 'Folded' ? ' out' : ''}">
      <span class="seat-no" aria-hidden="true">${String(index + 1).padStart(2, '0')}</span>
      <span class="seat-body"><strong title="${escapeText(player?.name ?? 'Open seat')}">${escapeText(player?.name ?? 'Open seat')}${index === you ? ' · You' : ''}</strong>
      <small class="seat-meta">${meta}</small></span>
      ${index === hand?.button ? '<span class="dealer" aria-label="Dealer">D</span>' : ''}
      ${stake > 0 && !hand?.result && !compact ? `<em class="seat-bet">Bet ${amount(stake)}</em>` : ''}</div>`;
    })
    .join('');
  return `<div class="felt${compact ? ' compact-felt' : ''}" aria-label="${size}-seat poker table">${seats}
    <div class="potboard"><span class="felt-mark" aria-hidden="true">FELT CIRCUIT</span>
    <div class="board">${Array.from({ length: 5 }, (_, i) => card(hand?.board?.[i])).join('')}</div>
    <div class="pot-label">${Number.isFinite(hand?.pot) ? `${hand.result || hand.settled ? 'Final pot' : 'Pot'} <b>${amount(hand.pot)}</b>` : 'Waiting for the deal'}</div></div></div>`;
}

export function tableMonitor(spotlight, names) {
  const status = spotlight?.status;
  const title = spotlight ? `${names[spotlight.format]} #${spotlight.serial}` : 'Six-max seating';
  const label =
    status === 'playing'
      ? 'In play'
      : status === 'registering'
        ? 'Registering'
        : status === 'finished'
          ? 'Final'
          : 'Layout';
  const size = spotlight?.format === 'ladder' ? 2 : 6;
  const hand = spotlight?.street ? spotlight : null;
  const winner = spotlight?.players.find((p) => p.place === 1);
  const detail = winner
    ? `${escapeText(winner.name)} won`
    : spotlight
      ? `${spotlight.players.length} of ${size} seats`
      : 'Six seats · No-limit Hold’em';
  const link = spotlight ? `#table/${encodeURIComponent(spotlight.id)}` : '#six';
  return `<section class="monitor" aria-label="Featured table">
    <div class="monitor-head"><span class="monitor-label">Table monitor</span><span class="monitor-status${status === 'playing' ? ' on' : ''}">${label}</span></div>
    <div class="monitor-title"><h2>${escapeText(title)}</h2><span>${spotlight?.exhibition ? 'Exhibition' : spotlight ? 'Ranked' : 'Format preview'}</span></div>
    ${tableSurface({ size, players: spotlight?.players ?? [], hand, compact: true })}
    <div class="monitor-foot"><span>${detail}${spotlight?.number ? ` · ${spotlight.number} hands` : ''}</span><a href="${link}">${status === 'finished' ? 'View result' : spotlight ? 'Open table' : 'View format'} <span aria-hidden="true">↗</span></a></div>
  </section>`;
}
