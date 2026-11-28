// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
export const STREETS = Object.freeze(['any', 'preflop', 'flop', 'turn', 'river']);
export const CONDITIONS = Object.freeze([
  'always', 'premium', 'pocket-pair', 'suited', 'connected', 'made-pair', 'flush-draw', 'free', 'cheap', 'short-stack',
]);
export const ACTIONS = Object.freeze(['fold', 'check', 'call', 'min', 'half-pot', 'pot', 'all-in']);

const version = 'felt-strategy/v1';
const encoder = new TextEncoder();

// Accept JSON data properties only. Inspect descriptors before reading so validation never calls a getter.
function dataField(object, key) {
  const field = Object.getOwnPropertyDescriptor(object, key);
  if (!field?.enumerable || !Object.hasOwn(field, 'value')) throw Error('Expected a plain strategy field.');
  return field.value;
}

function fields(object, keys, label) {
  if (!object || typeof object !== 'object' ||
      (Object.getPrototypeOf(object) !== Object.prototype && Object.getPrototypeOf(object) !== null) ||
      Reflect.ownKeys(object).length !== keys.length) {
    throw Error(`${label} must have exactly these fields: ${keys.join(', ')}.`);
  }
  return keys.map((key) => dataField(object, key));
}

export function validateStrategy(value) {
  const [wireVersion, name, input, fallback] = fields(value, ['version', 'name', 'rules', 'fallback'], 'Strategy');
  if (wireVersion !== version) throw Error('Expected strategy version felt-strategy/v1.');
  if (typeof name !== 'string' || !name.length || name.length > 32 || /[^\x20-\x7e]/u.test(name) || !name.trim()) {
    throw Error('Use a printable name of 1 to 32 characters.');
  }
  if (fallback !== 'check-fold' && fallback !== 'check-call') throw Error('Use check-fold or check-call as fallback.');
  if (!Array.isArray(input) || input.length < 1 || input.length > 16 || Reflect.ownKeys(input).length !== input.length + 1) {
    throw Error('Provide an ordered list of 1 to 16 rules.');
  }

  const rules = [];
  for (let i = 0; i < input.length; i++) {
    const label = `Rule ${i + 1}`;
    const [street, when, action] = fields(dataField(input, i), ['street', 'when', 'action'], label);
    if (!STREETS.includes(street)) throw Error(`${label} has an unknown street.`);
    if (!CONDITIONS.includes(when)) throw Error(`${label} has an unknown condition.`);
    if (!ACTIONS.includes(action)) throw Error(`${label} has an unknown action.`);
    rules.push({ street, when, action });
  }

  const strategy = { version, name, rules, fallback };
  if (encoder.encode(JSON.stringify(strategy)).length > 2048) throw Error('Strategy exceeds 2048 UTF-8 bytes.');
  return strategy;
}

export function parseStrategy(text) {
  if (typeof text !== 'string') throw Error('Expected strategy JSON text.');
  if (text.length > 8192 || encoder.encode(text).length > 8192) throw Error('Import exceeds 8192 UTF-8 bytes.');
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw Error('Invalid strategy JSON.');
  }
  return validateStrategy(value);
}

const ranks = '23456789TJQKA';
const boardSize = { preflop: 0, flop: 3, turn: 4, river: 5 };
const isCard = (card) => typeof card === 'string' && card.length === 2 && ranks.includes(card[0]) && 'shdc'.includes(card[1]);
const chips = (n) => Number.isSafeInteger(n) && n >= 0;

function condition(when, hand) {
  const { legal, big } = hand;
  switch (when) {
    case 'always': return true;
    case 'free': return legal.check === true;
    case 'cheap': return chips(legal.call) && legal.call > 0 && chips(big) && legal.call <= 2 * big;
    case 'short-stack': {
      const stack = hand.stacks?.[hand.actor];
      return chips(stack) && chips(big) && big > 0 && stack <= 10 * big;
    }
  }

  if (!Array.isArray(hand.hole) || hand.hole.length !== 2) return false;
  const [a, b] = hand.hole;
  if (!isCard(a) || !isCard(b)) return false;
  const pair = a[0] === b[0];
  switch (when) {
    case 'premium': return pair ? 'JQKA'.includes(a[0]) : 'AK'.includes(a[0]) && 'AK'.includes(b[0]);
    case 'pocket-pair': return pair;
    case 'suited': return a[1] === b[1];
    case 'connected': {
      const gap = Math.abs(ranks.indexOf(a[0]) - ranks.indexOf(b[0]));
      return gap === 1 || gap === 12; // Ace can connect to either king or two.
    }
  }

  const { board, street } = hand;
  if (street === 'preflop' || !Array.isArray(board) || board.length !== boardSize[street] || !board.every(isCard)) return false;
  if (when === 'made-pair') return pair || board.some((card) => card[0] === a[0] || card[0] === b[0]);
  // Exactly four to a flush with a card still to come. A four-flush on the board alone is public to everyone.
  return street !== 'river' && [a, b].some((hole) =>
    [a, b, ...board].filter((card) => card[1] === hole[1]).length === 4);
}

function actionMove(action, hand) {
  const { legal } = hand;
  if (action === 'check' || action === 'fold') return legal[action] === true ? { move: action, amount: null } : null;
  const canCall = chips(legal.call) && legal.call > 0;
  if (action === 'call') return canCall ? { move: 'call', amount: null } : null;

  const wager = legal.wager;
  if (!wager) {
    // A short all-in call is still an all-in even when raising is closed.
    if (action === 'all-in' && canCall && legal.call === hand.stacks?.[hand.actor]) return { move: 'call', amount: null };
    return null;
  }
  const { move, min, max } = wager;
  if ((move !== 'bet' && move !== 'raise') || !chips(min) || min === 0 || !chips(max) || min > max) return null;
  if (action === 'all-in') return { move, amount: max };
  if (action === 'min') return { move, amount: min };

  // First match the current price, then raise by a fraction of the pot after calling.
  const invested = hand.bets?.[hand.actor];
  const call = legal.call ?? 0;
  if (!chips(hand.pot) || !chips(invested) || !chips(call)) return null;
  const potAfterCall = hand.pot + call;
  const increment = action === 'half-pot' ? Math.round(potAfterCall / 2) : potAfterCall;
  return { move, amount: Math.min(max, Math.max(min, invested + call + increment)) };
}

export function decide(strategy, hand) {
  // The dealer supplies legal options only to the acting seat. A spectator or another seat gets null.
  if (!hand?.legal || hand.result || !chips(hand.actor) || !Object.hasOwn(boardSize, hand.street)) return null;
  const { rules, fallback } = validateStrategy(strategy);
  for (const [index, { street, when, action }] of rules.entries()) {
    if ((street !== 'any' && street !== hand.street) || !condition(when, hand)) continue;
    const choice = actionMove(action, hand);
    if (!choice) continue;
    const played = choice.amount === null ? choice.move : `${choice.move} to ${choice.amount}`;
    const sizing = action === choice.move ? '' : ` (${action})`;
    return { ...choice, reason: `Rule ${index + 1}: ${when} on ${hand.street}, so ${played}${sizing}.`, rule: index };
  }

  const choice = actionMove('check', hand) ?? (fallback === 'check-call' ? actionMove('call', hand) : null) ?? actionMove('fold', hand);
  if (!choice) return null;
  return { ...choice, reason: `Fallback ${fallback}: no applicable rule. Selected ${choice.move}.`, rule: null };
}
