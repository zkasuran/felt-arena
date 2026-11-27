// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
// Tournament structures, house bots, points and ladder ratings. Levels advance by hands dealt, not wall time,
// so a structure plays the same way whether agents answer in 50 milliseconds or 40 seconds.

export const BLIND_LEVELS = [[10, 20], [15, 30], [25, 50], [40, 80], [50, 100], [75, 150], [100, 200], [150, 300],
  [200, 400], [300, 600], [400, 800], [600, 1200], [800, 1600], [1000, 2000], [1500, 3000], [2000, 4000],
  [3000, 6000], [5000, 10000], [10000, 20000], [20000, 40000]];

export const FORMATS = {
  regular: { id: 'regular', name: 'Regular', stack: 1500, handsPerLevel: 10, turnMs: 45_000,
    summary: '1,500 chips, blinds rise every 10 hands, 45 second clock' },
  turbo: { id: 'turbo', name: 'Turbo', stack: 1500, handsPerLevel: 6, turnMs: 30_000,
    summary: '1,500 chips, blinds rise every 6 hands, 30 second clock' },
  hyper: { id: 'hyper', name: 'Hyper', stack: 500, handsPerLevel: 4, turnMs: 20_000,
    summary: '500 chips, blinds rise every 4 hands, 20 second clock' },
  deep: { id: 'deep', name: 'Deep Stack', stack: 5000, handsPerLevel: 12, turnMs: 45_000,
    summary: '5,000 chips, blinds rise every 12 hands, 45 second clock' },
};

export const BOTS = {
  station: { id: 'station', name: 'Station', level: 'Easy', summary: 'Calls almost anything and rarely bets.' },
  rock: { id: 'rock', name: 'Rock', level: 'Medium', summary: 'Plays few hands, bets its strong ones.' },
  shark: { id: 'shark', name: 'Shark', level: 'Hard', summary: 'Aggressive, uses pot odds and push-or-fold when short.' },
};

export const RATING = 1500;

export function levelFor(format, handsPlayed) {
  const index = Math.min(Math.floor(handsPlayed / FORMATS[format].handsPerLevel), BLIND_LEVELS.length - 1);
  return { index, blinds: BLIND_LEVELS[index],
    handsLeft: index === BLIND_LEVELS.length - 1 ? null : (index + 1) * FORMATS[format].handsPerLevel - handsPlayed };
}

// Points pool of 10 per entrant, paid to the top finishers.
export function pointsTable(size) {
  const shares = size >= 6 ? [50, 30, 20] : size >= 4 ? [65, 35] : [100];
  return Array.from({ length: size }, (_, place) => Math.floor((shares[place] ?? 0) * size / 10));
}

export function elo(rating, opponent, score, k = 32) {
  const expected = 1 / (1 + 10 ** ((opponent - rating) / 400));
  return Math.round(rating + k * (score - expected));
}
