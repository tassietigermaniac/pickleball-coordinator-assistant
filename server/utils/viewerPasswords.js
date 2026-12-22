const crypto = require('crypto');

const PICKLEBALL_WORDS = [
  'paddle',
  'pickle',
  'rally',
  'kitchen',
  'serve',
  'dink',
  'volley',
  'lob',
  'court',
  'spin',
  'net',
  'baseline',
  'forehand',
  'backhand',
  'drop',
  'smash',
  'return',
  'partner',
  'match',
  'point',
];

function pickWord(except = null) {
  let word = PICKLEBALL_WORDS[crypto.randomInt(0, PICKLEBALL_WORDS.length)];
  while (except && word === except) {
    word = PICKLEBALL_WORDS[crypto.randomInt(0, PICKLEBALL_WORDS.length)];
  }
  return word;
}

function randomThreeDigits() {
  return String(crypto.randomInt(0, 1000)).padStart(3, '0');
}

// Two different lowercase pickleball words followed by three digits, e.g.
// "dinkrally482". Easy to read out and type on a phone (no capitals or
// symbols): 20 x 19 x 1000 = 380,000 combinations. Repeated wrong guesses are
// limited by lib/loginLimits.js.
function randomViewerPassword() {
  const first = pickWord();
  const second = pickWord(first);
  return `${first}${second}${randomThreeDigits()}`;
}

module.exports = { randomViewerPassword, PICKLEBALL_WORDS };
