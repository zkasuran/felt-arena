// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
const rule = (street, when, action) => ({ street, when, action });
const preset = (id, title, description, rules, fallback = 'check-fold') => ({
  id, title, description, strategy: { version: 'felt-strategy/v1', name: title, rules, fallback },
});

export const PRESETS = [
  preset('railbird', 'Railbird', 'Wait for a premium start. Bet small with a pair and let expensive draws go.', [
    rule('preflop', 'premium', 'pot'),
    rule('preflop', 'pocket-pair', 'call'),
    rule('any', 'made-pair', 'min'),
    rule('any', 'made-pair', 'call'),
  ]),
  preset('neon-draw', 'Neon Draw', 'See flops with suited cards. Play a flush draw for half the pot when a wager is available.', [
    rule('preflop', 'premium', 'min'),
    rule('preflop', 'suited', 'call'),
    rule('flop', 'flush-draw', 'half-pot'),
    rule('turn', 'flush-draw', 'half-pot'),
    rule('any', 'made-pair', 'call'),
    rule('any', 'cheap', 'call'),
  ]),
  preset('pressure-line', 'Pressure Line', 'Open a premium hand for the pot. Shove with a short stack when betting is open.', [
    rule('any', 'short-stack', 'all-in'),
    rule('preflop', 'premium', 'pot'),
    rule('any', 'made-pair', 'pot'),
    rule('any', 'made-pair', 'call'),
    rule('preflop', 'connected', 'call'),
  ]),
  preset('river-watch', 'River Watch', 'Check when it is free. Call a bet to see the next card rather than raising.', [
    rule('any', 'free', 'check'),
    rule('any', 'always', 'call'),
  ], 'check-call'),
];
