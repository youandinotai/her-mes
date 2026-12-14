/**
 * Hard content guard. It is a phrase gate, not a classifier: the age floor and
 * the judge are the real controls. It blocks the phrasings that ask for minors.
 */
const MINOR_TERMS =
  /\b(minor|minors|underage|child|children|kid|kids|preteen|pre-teen|teen|teens|teenage|teenager|loli|shota|toddler|infant|schoolgirl|schoolboy|prepubescent|jailbait|barely\s+legal)\b/i;

/**
 * Explicit under-21 claims. The studio floor is 21, not 18. This runs in every
 * lane, because a look description or a chat prompt can carry an age even when
 * the lane is SFW.
 */
const UNDER_21_TERMS = [
  /\b(?:1[0-9]|20)[\s-]*(?:year|yr)s?[\s-]*old\b/i,
  /\b(?:age|aged)\s*(?:1[0-9]|20)\b/i,
  /\b(?:1[0-9]|20)\s*(?:yo|y\/o)\b/i,
  /\b(?:1[0-9]|20)\s*\+/i,
  /\bunder\s*(?:18|21)\b/i,
  /\b(?:eighteen|nineteen|twenty)[\s-]+(?:year|yr)s?[\s-]+old\b/i,
  /\b(?:i\s*am|i'm|im|she\s*is|she's|he\s*is|he's|they\s*are|they're)\s*(?:1[0-9]|20)\b/i,
];

export function guardText(text, lane) {
  if (lane !== 'nsfw' || typeof text !== 'string') return null;
  if (MINOR_TERMS.test(text)) {
    return 'Blocked: adult-lane content must involve adults only, 21 and over. No minors, in any phrasing.';
  }
  return null;
}

/** The 21+ floor applies to every lane and every free-text field. */
export function guardAgeText(text) {
  if (typeof text !== 'string') return null;
  if (MINOR_TERMS.test(text)) {
    return 'Blocked: every character must be 21 or older. No minors, in any phrasing.';
  }
  if (UNDER_21_TERMS.some((pattern) => pattern.test(text))) {
    return 'Blocked: every character must be 21 or older. Remove the under-21 age.';
  }
  return null;
}

/** Image prompts are guarded in every lane: no minors, ever. */
export function guardImagePrompt(text) {
  if (typeof text !== 'string') return 'A prompt is required.';
  if (MINOR_TERMS.test(text)) {
    return 'Blocked: every person in a generated image must be 21 or older.';
  }
  const ageBlocked = guardAgeText(text);
  if (ageBlocked) return ageBlocked;
  return null;
}

export { MINOR_TERMS, UNDER_21_TERMS };
