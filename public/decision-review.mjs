// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import { escapeText as esc } from './room-view.mjs';

const action = ({ move, amount }) => `${esc(move)}${amount == null ? '' : ` ${Number(amount).toLocaleString()}`}`;

export function mountDecisionReview(root, { eid, receipt, players, api, owner, login }) {
  if (!receipt.moves.length) return;
  const seats = [...new Set(receipt.moves.map(({ seat }) => seat))];
  const panel = document.createElement('section');
  panel.className = 'section panel decision-review';
  panel.innerHTML = `<div class="ey">Agent Studio / Hand review</div><h2>What would your agent do?</h2><p>Compare your saved strategy with a seat’s recorded actions. The rules see only what that seat could see at each decision.</p><label>Seat<select class="field">${seats.map((seat) => `<option value="${seat}">${esc(players[seat]?.name ?? `Seat ${seat + 1}`)}</option>`).join('')}</select></label><div class="actions"><button type="button" class="btn soft">Compare decisions</button><a href="#studio">Open Agent Studio →</a></div><p role="status"></p><div data-review></div>`;
  const button = panel.querySelector('button');
  const status = panel.querySelector('[role="status"]');
  const output = panel.querySelector('[data-review]');
  const selector = panel.querySelector('select');
  selector.onchange = () => { output.replaceChildren(); status.textContent = ''; };
  button.onclick = async () => {
    const did = owner();
    if (!did) { login(); return; }
    const active = () => panel.isConnected && did === owner();
    button.disabled = selector.disabled = true;
    output.replaceChildren();
    status.textContent = 'Reconstructing the recorded decisions…';
    try {
      const { profile } = await api('agent-get', {});
      if (!active()) return;
      if (!profile) throw Error('Save a strategy in Agent Studio to compare decisions.');
      const { review } = await api('compare', { event: eid, receipt: receipt.id, seat: Number(selector.value), strategy: profile.strategy });
      if (!active()) return;
      status.textContent = `${review.name} matched ${review.matches} of ${review.decisions.length} recorded decisions.`;
      output.innerHTML = `<ol class="review-lines">${review.decisions.map((d) => `<li><div class="ey">Decision ${Number(d.step)} / ${esc(d.street)} · ${Number(d.pot).toLocaleString()} in pot</div><b>Recorded: ${action(d.actual)} · Agent: ${action(d.choice)}</b><p>${esc(d.choice.reason)}</p></li>`).join('')}</ol><p class="hint">Each comparison starts from the recorded position. A different action would change later turns.</p>`;
    } catch (error) {
      if (active()) status.textContent = error.message;
    } finally {
      button.disabled = selector.disabled = false;
    }
  };
  root.append(panel);
}
