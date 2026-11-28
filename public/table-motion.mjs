// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
function fly(felt, from, to) {
  if (!from || !to) return;
  const center = (node) => {
    const rect = node.getBoundingClientRect();
    return [rect.left + rect.width / 2, rect.top + rect.height / 2];
  };
  const [x, y] = center(from);
  const [endX, endY] = center(to);
  const rect = felt.getBoundingClientRect();
  const chip = document.createElement('span');
  chip.className = 'motion-chip';
  chip.setAttribute('aria-hidden', 'true');
  felt.append(chip);
  const start = `translate(${x - rect.left}px, ${y - rect.top}px)`;
  const end = `translate(${endX - rect.left}px, ${endY - rect.top}px)`;
  chip.animate([{ transform: start, opacity: 0.9 }, { transform: end, opacity: 0.25 }],
    { duration: 400, easing: 'cubic-bezier(.23,.74,.36,1)' }).finished.then(() => chip.remove(), () => chip.remove());
}

export function animateTable(root, before, after) {
  if (!before || !after || document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const felt = root.querySelector('.felt');
  if (!felt?.animate) return;
  const same = before.id === after.id;
  const oldCards = same ? before.board.length : 0;
  [...felt.querySelectorAll('.board .card')].slice(oldCards, after.board.length).forEach((card, i) => {
    card.animate([{ transform: 'translateY(-15px) rotateY(-65deg)', opacity: 0.25 }, { transform: 'none', opacity: 1 }],
      { duration: 360, delay: i * 65, easing: 'ease-out', fill: 'backwards' });
  });
  if (!same || after.turn !== before.turn + 1) return;
  const pot = felt.querySelector('.pot-label');
  const seat = (index) => felt.querySelector(`[data-seat-index="${index}"]`);
  if (after.result && !before.result) {
    for (const winner of new Set(after.result.pots.flatMap(({ winners }) => winners))) fly(felt, pot, seat(winner));
  } else if (after.pot > before.pot) {
    fly(felt, seat(after.moves.at(-1)?.seat), pot);
  }
  if (after.actor >= 0 && before.actor !== after.actor) {
    seat(after.actor)?.animate([{ scale: '1.05' }, { scale: '1' }], { duration: 270, easing: 'ease-out' });
  }
}
