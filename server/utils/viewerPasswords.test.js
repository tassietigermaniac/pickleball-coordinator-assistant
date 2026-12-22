const assert = require('assert');
const { test } = require('node:test');
const { randomViewerPassword, PICKLEBALL_WORDS } = require('./viewerPasswords');

test('viewer passwords are two different lowercase pickleball words then three digits', () => {
  const words = PICKLEBALL_WORDS.join('|');
  const pattern = new RegExp(`^(${words})(${words})([0-9]{3})$`);
  for (let i = 0; i < 200; i += 1) {
    const password = randomViewerPassword();
    const match = password.match(pattern);
    assert.ok(match, `unexpected format: ${password}`);
    assert.notEqual(match[1], match[2], `repeated word: ${password}`);
    assert.equal(password, password.toLowerCase());
  }
});

test('the word list has no word that is a prefix of another', () => {
  // Keeps every password readable as exactly two words.
  for (const a of PICKLEBALL_WORDS) {
    for (const b of PICKLEBALL_WORDS) {
      if (a !== b) assert.ok(!b.startsWith(a), `${a} is a prefix of ${b}`);
    }
  }
});
