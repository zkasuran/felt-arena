// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
export function setupNavigation(nav) {
  const groups = [...nav.querySelectorAll('.nav-group')];
  let opened = null;
  let pinned = false;
  let suppressFocus = false;
  let pressedWhilePinned = false;

  function open(group, pin = false) {
    opened = group;
    pinned = pin;
    groups.forEach((item) => {
      const active = item === group;
      item.querySelector('button').setAttribute('aria-expanded', String(active));
      item.querySelector('.nav-list').hidden = !active;
    });
  }
  groups.forEach((group) => {
    const trigger = group.querySelector('button');
    const links = [...group.querySelectorAll('a')];
    group.addEventListener('pointerenter', (e) => {
      if (e.pointerType === 'mouse' && opened !== group) open(group);
    });
    group.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'mouse' && opened === group && !pinned && !group.contains(document.activeElement))
        open(null);
    });
    trigger.addEventListener('pointerdown', () => {
      pressedWhilePinned = opened === group && pinned;
    });
    group.addEventListener('focusin', () => {
      if (!suppressFocus && opened !== group) open(group);
    });
    trigger.addEventListener('click', (e) => {
      if (e.detail ? pressedWhilePinned : opened === group) open(null);
      else open(group, true);
    });
    group.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      open(group, true);
      const ix = links.indexOf(document.activeElement);
      const next =
        ix === -1
          ? e.key === 'ArrowDown'
            ? 0
            : links.length - 1
          : (ix + (e.key === 'ArrowDown' ? 1 : -1) + links.length) % links.length;
      links[next].focus();
    });
    group.addEventListener('focusout', (e) => {
      if (opened === group && !group.contains(e.relatedTarget)) open(null);
    });
  });
  document.addEventListener('pointerdown', (e) => {
    if (!nav.contains(e.target)) open(null);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !opened) return;
    const group = opened;
    const returnFocus = group.contains(document.activeElement);
    e.preventDefault();
    open(null);
    if (returnFocus) {
      suppressFocus = true;
      group.querySelector('button').focus();
      suppressFocus = false;
    }
  });
  nav.addEventListener('click', (e) => {
    if (e.target.closest('a')) open(null);
  });
  window.addEventListener('hashchange', () => open(null));
  return (route) => {
    const key =
      { pool: 'clubs', event: 'clubs', clubhand: 'clubs', hand: 'history', table: 'lobby' }[route] ?? route;
    nav.querySelectorAll('a').forEach((a) => {
      if (a.hash === '#' + key) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    groups.forEach((g) =>
      g.querySelector('button').classList.toggle('selected', Boolean(g.querySelector('[aria-current=page]'))),
    );
  };
}
