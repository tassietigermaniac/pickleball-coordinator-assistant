// Player names are shown in every roster, match and stats list, so keep them bounded.
const MAX_PLAYER_NAME_LENGTH = 80;

function playerNameError(name) {
  if (typeof name !== 'string' || !name.trim()) return 'Name is required.';
  if (name.trim().length > MAX_PLAYER_NAME_LENGTH) {
    return `Name must be ${MAX_PLAYER_NAME_LENGTH} characters or fewer.`;
  }
  return null;
}

module.exports = { MAX_PLAYER_NAME_LENGTH, playerNameError };
