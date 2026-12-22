export function validatePlayerName(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed.length === 0) return 'Name cannot be empty.';
  if (trimmed.length > 50) return 'Name must be 50 characters or fewer.';
  if (!/^[\w\s'-]+$/u.test(trimmed)) return 'Name contains invalid characters.';
  return null;
}

export function validateRating(value: number): string | null {
  if (!Number.isFinite(value)) return 'Rating must be a number.';
  if (value < 1 || value > 10) return 'Rating must be between 1 and 10.';
  return null;
}

export function validateScore(value: number): string | null {
  if (!Number.isInteger(value)) return 'Score must be a whole number.';
  if (value < 0) return 'Score cannot be negative.';
  if (value > 99) return 'Score seems unrealistically high.';
  return null;
}

/** Sanitise a free-text string for safe display (strip control characters). */
export function sanitiseText(input: string): string {
  return input.replace(/[\u0000-\u001F\u007F]/g, '').trim();
}

/** Point win percentage as a display string, e.g. "57%" or "—" if no points played. */
export function pointWinPct(pointsWon: number, pointsLost: number): string {
  const total = pointsWon + pointsLost;
  return total === 0 ? '—' : `${Math.round((pointsWon / total) * 100)}%`;
}
