/**
 * Hard content guard. It is a phrase gate, not a classifier: the age floor and
 * the judge are the real controls. It blocks the phrasings that ask for minors.
 */
const MINOR_TERMS =
  /\b(minor|minors|underage|child|children|kid|kids|preteen|pre-teen|loli|shota|toddler|infant|schoolgirl|schoolboy|prepubescent|jailbait)\b/i;

export function guardText(text, lane) {
  if (lane !== 'nsfw' || typeof text !== 'string') return null;
  if (MINOR_TERMS.test(text)) {
    return 'Blocked: adult-lane content must involve adults only, 21 and over. No minors, in any phrasing.';
  }
  return null;
}

/** Image prompts are guarded in every lane: no minors, ever. */
export function guardImagePrompt(text) {
  if (typeof text !== 'string') return 'A prompt is required.';
  if (MINOR_TERMS.test(text)) {
    return 'Blocked: every person in a generated image must be 21 or older.';
  }
  return null;
}

export { MINOR_TERMS };
