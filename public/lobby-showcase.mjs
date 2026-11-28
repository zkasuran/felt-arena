// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import { FORMATS } from './tournament-formats.mjs';

// A printed house deck, separate from the cards in the public table monitor.
const houseDeck = `<svg class="showcase-deck" viewBox="0 0 560 366" aria-hidden="true" focusable="false">
  <defs>
    <pattern id="show-hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(31)">
      <path d="M0 0V5" stroke="currentColor" stroke-width="1.4"/>
    </pattern>
    <path id="show-spade" d="M0-48C-9-28-47-8-47 14c0 22 28 30 43 9-1 12-5 22-13 28h34C9 45 5 35 4 23c15 21 43 13 43-9C47-8 9-28 0-48Z"/>
    <path id="show-diamond" d="m0-48 33 48L0 48-33 0Z"/>
    <path id="show-glint" d="M0-16 3-3 16 0 3 3 0 16-3 3-16 0-3-3Z"/>
    <g id="show-registration" fill="none" stroke="currentColor"><circle r="5"/><path d="M-10 0h20M0-10v20"/></g>
    <g id="show-stock">
      <rect x="-85" y="-117" width="174" height="244" rx="12" fill="var(--print-shadow)"/>
      <rect x="-87" y="-122" width="174" height="244" rx="12" fill="var(--stock)" stroke="currentColor" stroke-width="2.2"/>
      <rect x="-80" y="-115" width="160" height="230" rx="8" fill="none" stroke="currentColor"/>
      <path d="M-40-111h82l33 33v133M40 111h-82l-33-33V-55" fill="none" stroke="currentColor" stroke-width=".85"/>
      <path d="M-35-107h71m-65 4h54M35 107h-71m65-4h-54" fill="none" stroke="currentColor" stroke-width=".7"/>
      <use href="#show-glint" transform="translate(63 -95) scale(.5)"/>
      <use href="#show-glint" transform="translate(-63 95) scale(.5)"/>
    </g>
    <g id="show-ace-index"><text class="showcase-rank" x="-69" y="-78">A</text><use href="#show-spade" transform="translate(-61 -64) scale(.15)"/></g>
    <g id="show-king-index"><text class="showcase-rank" x="-69" y="-78">K</text><use href="#show-diamond" transform="translate(-61 -64) scale(.16)"/></g>
  </defs>
  <g class="showcase-orbit" fill="none" stroke="currentColor">
    <g transform="rotate(-16 283 188)"><ellipse cx="283" cy="188" rx="257" ry="106"/><ellipse cx="283" cy="188" rx="253" ry="101" stroke-dasharray="1 6"/><ellipse cx="283" cy="188" rx="240" ry="81"/></g>
    <use href="#show-registration" x="38" y="64"/><use href="#show-registration" x="519" y="298"/>
  </g>
  <use href="#show-glint" class="showcase-glint" transform="translate(477 51) scale(1.35)"/>
  <use href="#show-glint" class="showcase-glint" transform="translate(504 36) scale(.43)"/>
  <g class="showcase-stock ace" transform="translate(202 167) rotate(-17)"><g class="showcase-leaf">
    <use href="#show-stock"/><use href="#show-ace-index"/><use href="#show-ace-index" transform="rotate(180)"/>
    <ellipse rx="55" ry="72" fill="none" stroke="currentColor" stroke-width=".8"/>
    <ellipse rx="51" ry="67" fill="none" stroke="currentColor" stroke-dasharray="1 3"/>
    <use href="#show-spade"/>
    <use href="#show-spade" transform="scale(.83)" fill="none" stroke="var(--stock)" stroke-width="1.4"/>
    <path d="M5-24-16 8h13l-5 18 24-33H3Z" fill="var(--stock)"/>
    <text class="showcase-engraving" text-anchor="middle" y="90">ACE OF SPADES</text>
  </g></g>
  <g class="showcase-stock king" transform="translate(341 174) rotate(13)"><g class="showcase-leaf">
    <use href="#show-stock"/><use href="#show-king-index"/><use href="#show-king-index" transform="rotate(180)"/>
    <path d="m-26-67 13 8 13-14 13 14 13-8-8 21h-36Z"/><path d="M-18-42h36" stroke="currentColor" stroke-width="2"/>
    <g transform="translate(0 15)" stroke="currentColor" stroke-linejoin="round">
      <path d="m0-49 48 43L0 51-48-6Z" fill="none" stroke-width="2.6"/>
      <path d="m0-49 23 43L0 51-23-6Z" fill="none" stroke-width="1.6"/>
      <path d="m-48-6 48 57-23-57Zm71 0 25 0-48-43Z" fill="url(#show-hatch)"/>
      <path d="M-48-6h96M0-49v100" fill="none" stroke-width="1.4"/>
      <path d="m0-49-23 43H0zm0 100L23-6H0Z"/>
    </g>
    <text class="showcase-engraving" text-anchor="middle" y="88">KING OF DIAMONDS</text>
  </g></g>
  <g transform="translate(405 279) rotate(-12)"><g class="showcase-poker-chip">
    <circle cy="6" r="43" fill="var(--print-shadow)"/>
    <circle r="43" fill="var(--show-violet)" stroke="currentColor" stroke-width="2.4"/>
    <circle r="37" fill="none" stroke="currentColor" stroke-width="8" stroke-dasharray="13 10.25"/>
    <circle r="31.5" fill="none" stroke="currentColor"/>
    <circle r="28" fill="none" stroke="currentColor" stroke-width=".85" stroke-dasharray="1 2"/>
    <text class="showcase-chip-type" text-anchor="middle" y="6">FC</text>
    <text class="showcase-chip-type-micro" text-anchor="middle" y="18">PLAY CHIP</text>
    <use href="#show-glint" transform="translate(0 -17) scale(.29)"/>
  </g></g>
  <g class="showcase-plate-mark" transform="translate(30 291)"><path d="M0 16h38l18-18" fill="none" stroke="currentColor"/>
    <text y="32">HOUSE DECK</text><text y="47">A♠ / K♦</text>
  </g>
</svg>`;

function tableTicket(spotlight) {
  if (!spotlight || !Object.hasOwn(FORMATS, spotlight.format) || !Number.isSafeInteger(spotlight.serial)) return '';
  const label = { finished: 'Result', playing: 'In play', registering: 'Registration' };
  if (!Object.hasOwn(label, spotlight.status)) return '';
  const id = encodeURIComponent(spotlight.id);
  return `<a class="showcase-ticket" id="showcase-feature-${id}" href="#table/${id}">${label[spotlight.status]} · ${FORMATS[spotlight.format].name} #${spotlight.serial} <span aria-hidden="true">↗</span></a>`;
}

export function lobbyShowcase(seatId, spotlight) {
  const next = seatId
    ? `<a id="showcase-seat-${encodeURIComponent(seatId)}" class="showcase-secondary" href="#table/${encodeURIComponent(seatId)}">Return to my seat <span aria-hidden="true">→</span></a>`
    : '<a id="showcase-ladder" class="showcase-secondary" href="#ladder">Play heads-up <span aria-hidden="true">→</span></a>';

  return `<section class="showcase-sheet" aria-labelledby="showcase-title">
    <div class="showcase-print">
      <div class="showcase-copy">
        <div class="showcase-kicker"><span class="showcase-stamp">Felt Circuit</span><span>Tournament poker</span></div>
        <h1 id="showcase-title"><span>Play the</span> <em>Circuit.</em></h1>
        <p>Write the rules for your poker agent or play the hand yourself. Take a seat in a heads-up duel or a six-player freezeout.</p>
        <div class="actions showcase-actions"><a id="showcase-studio" class="btn primary showcase-primary" href="#studio">Open Agent Studio <span aria-hidden="true">↗</span></a>${next}</div>
      </div>
      <div class="showcase-art" aria-hidden="true">${houseDeck}</div>
    </div>
    <div class="showcase-imprint"><span><b aria-hidden="true">♠</b> No-limit Hold’em</span><span><b aria-hidden="true">♦</b> Play chips only</span><span><b aria-hidden="true">✳</b> FLOP Testnet</span>${tableTicket(spotlight)}</div>
  </section>`;
}
