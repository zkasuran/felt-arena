// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import { card, escapeText } from './room-view.mjs';
import { SCENARIOS } from './strategy-lab.mjs';
import { decide } from './strategy.mjs';

const chips = (amount) => amount.toLocaleString('en-US');

const drill = `
  <section class="studio-lab-drill stack" aria-label="Decision drill">
    <header><div class="ey">Modeled situations · Play chips</div><h3>Decision drill</h3>
      <p>Try the same hand before and after editing a rule. The first matching rule with a legal move wins.</p></header>
    <label>Choose a situation<select class="field studio-lab-picker"></select></label>
    <div class="studio-lab-situation stack"></div>
    <div class="studio-lab-result tile" role="status" aria-atomic="true">
      <div class="ey">Agent decision</div><strong class="studio-lab-move"></strong>
      <p class="studio-lab-reason"></p>
    </div>
    <details class="studio-lab-guide"><summary>How to read the chips</summary>
      <p><b>Pot:</b> all chips in the middle before you act. <b>To call:</b> the extra chips needed to match the bet. A zero means you can check.</p>
      <p><b>Big blind:</b> the larger forced opening bet. A raise is shown as your total for this betting round, including chips you already put in.</p>
    </details>
  </section>`;

function situation({ description, hand }) {
  const board = hand.board.length ? hand.board.map(card).join('') : 'No community cards yet';
  return `<div>${escapeText(description)}</div>
    <dl class="studio-lab-cards tablecard stack deal-in">
      <div class="pair table-heading"><dt class="ey">Street</dt><dd class="badge">${escapeText(hand.street)}</dd></div>
      <div class="pair"><dt class="ey">Your cards</dt><dd class="hole">${hand.hole.map(card).join('')}</dd></div>
      <div class="pair"><dt class="ey">Board</dt><dd class="board flex tiny">${board}</dd></div>
    </dl>
    <dl class="studio-lab-facts format-facts" aria-label="Play chips before the decision">
      <div><dt>Pot</dt><dd>${chips(hand.pot)}</dd></div>
      <div><dt>To call</dt><dd>${chips(hand.legal.call ?? 0)}</dd></div>
      <div><dt>Big blind</dt><dd>${chips(hand.big)}</dd></div>
    </dl>`;
}

function moveLabel({ move, amount }, hand) {
  if (move === 'call') return `Call ${chips(hand.legal.call)} chips`;
  if (move === 'raise') return `Raise to ${chips(amount)} chips`;
  if (move === 'bet') return `Bet ${chips(amount)} chips`;
  return move[0].toUpperCase() + move.slice(1);
}

export function mountLab(root, strategy) {
  let picker = root.querySelector('.studio-lab-picker');
  if (!picker) {
    root.innerHTML = drill;
    picker = root.querySelector('.studio-lab-picker');
    for (const { id, title } of SCENARIOS) picker.add(new Option(title, id));
    // The editor can temporarily replace the drill while a draft is incomplete.
    if (SCENARIOS.some(({ id }) => id === root.dataset.labScenario)) picker.value = root.dataset.labScenario;
  }

  function update() {
    const scenario = SCENARIOS[picker.selectedIndex];
    const spot = root.querySelector('.studio-lab-situation');
    if (spot.dataset.scenario !== scenario.id) {
      spot.innerHTML = situation(scenario);
      spot.dataset.scenario = root.dataset.labScenario = scenario.id;
    }
    const decision = decide(strategy, scenario.hand);
    const label = decision ? moveLabel(decision, scenario.hand) : 'No move available';
    const reason = decision?.reason ?? 'This seat has no legal decision in this situation.';
    const moveNode = root.querySelector('.studio-lab-move');
    const reasonNode = root.querySelector('.studio-lab-reason');
    if (moveNode.textContent !== label) moveNode.textContent = label;
    if (reasonNode.textContent !== reason) reasonNode.textContent = reason;
  }

  picker.onchange = update;
  update();
}
