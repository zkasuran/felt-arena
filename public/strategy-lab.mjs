// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
// Seat projections for repeatable practice. Unseen opponent cards are deliberately absent.
export const SCENARIOS = [
  {
    id: 'button', title: 'Pocket kings on the button',
    description: 'You posted 20. The big blind is 40. Decide whether to complete or open the betting.',
    hand: {
      street: 'preflop', actor: 0, big: 40, hole: ['Kh', 'Ks'], board: [],
      stacks: [980, 960], bets: [20, 40], pot: 60,
      legal: { fold: true, check: false, call: 20, wager: { move: 'raise', min: 80, max: 1000 } },
    },
  },
  {
    id: 'four-hearts', title: 'Four to a flush',
    description: 'Your nine and ten have caught two hearts on the flop. You are first to act in a pot of 240.',
    hand: {
      street: 'flop', actor: 1, big: 40, hole: ['9h', 'Th'], board: ['2h', 'Kh', '7c'],
      stacks: [880, 880], bets: [0, 0], pot: 240,
      legal: { fold: true, check: true, call: null, wager: { move: 'bet', min: 40, max: 880 } },
    },
  },
  {
    id: 'closed-raise', title: 'A short raise with aces',
    description: 'You raised to 100. A short stack went all-in for 125 and the big blind called. The 25-chip increase does not reopen your raise.',
    hand: {
      street: 'preflop', actor: 3, big: 50, hole: ['As', 'Ac'], board: [],
      stacks: [1000, 975, 875, 900, 0, 1000], bets: [0, 25, 125, 100, 125, 0], pot: 375,
      legal: { fold: true, check: false, call: 25, wager: null },
    },
  },
  {
    id: 'river-price', title: 'The price on the river',
    description: 'You hold a pair of queens. The river pairs the board and your opponent bets 240 into 320.',
    hand: {
      street: 'river', actor: 0, big: 40, hole: ['Qs', '9c'], board: ['Qh', '5s', '8s', '2h', '2c'],
      stacks: [840, 600], bets: [0, 240], pot: 560,
      legal: { fold: true, check: false, call: 240, wager: { move: 'raise', min: 480, max: 840 } },
    },
  },
];
