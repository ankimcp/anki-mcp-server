/**
 * Deck-name rules for the tools that may create a normal deck (`createDeck`,
 * `changeDeck`). They mirror the AnkiMCP add-on's `_deck_name_helpers.py`.
 *
 * Anki itself accepts almost any `::`-separated name: it strips ASCII control
 * characters from each level, silently turns an empty or whitespace-only level
 * into a deck literally named `blank`, and only refuses a new name once 11 or
 * more missing ancestors would have to be created. None of that is what a
 * client asking for `Spanish::::Verbs` means, so both tools reject such names
 * up front with the same messages.
 *
 * The depth limit only guards creation: an existing deck of any depth (shared,
 * imported, made in Anki's UI) is always accepted.
 */

export const DECK_SEPARATOR = "::";

/**
 * Inside Anki's own limit: with no ancestor existing, an 11-level name is the
 * deepest Anki accepts.
 */
export const MAX_DECK_DEPTH = 10;

/** Shared wording for the tool descriptions. */
export const DECK_NAME_RULES_DOC =
  `Nest with "${DECK_SEPARATOR}" (e.g. "Spanish::Verbs::Irregular"); every ` +
  "level needs a name, and tabs, line breaks or other control characters are " +
  `not allowed. A deck that has to be created can have at most ${MAX_DECK_DEPTH} ` +
  "levels; an existing deck of any depth is fine.";

/**
 * A deck name the rules reject. `createErrorResponse` reports `hint` and
 * `deckName` alongside the message.
 */
export class DeckNameValidationError extends Error {
  constructor(
    message: string,
    public readonly hint: string,
    public readonly deckName: string,
  ) {
    super(message);
    this.name = "DeckNameValidationError";
  }
}

/** A deck from `deckNamesAndIds`: [stored name, id]. */
export type ExistingDeck = [name: string, id: number];

// Rust's char::is_ascii_control, which Anki strips from every level.
// eslint-disable-next-line no-control-regex
const CONTROL_CHAR = /[\u0000-\u001f\u007f]/u;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/gu;

// Python's str.isspace, as the add-on uses it: what Anki trims from a level,
// together with ':'.
const WHITESPACE =
  "\\t\\n\\v\\f\\r\\u001c-\\u001f \\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const BLANK = new RegExp(`^[${WHITESPACE}:]*$`, "u");
const TRIMMED = new RegExp(`^[${WHITESPACE}:]+|[${WHITESPACE}:]+$`, "gu");

function isBlank(text: string): boolean {
  return BLANK.test(text);
}

function withoutControlChars(text: string): string {
  return text.replace(CONTROL_CHARS, "");
}

/**
 * `name` without its control characters, if that is a name the caller can be
 * pointed at: structurally valid, and split into the same levels as `name`
 * (so removing a character didn't join two ':' into a new separator, as in
 * `A:\x01:B`).
 */
function suggestedName(name: string): string | undefined {
  const cleaned = withoutControlChars(name);
  const parts = cleaned.split(DECK_SEPARATOR);
  const expected = name.split(DECK_SEPARATOR).map(withoutControlChars);
  const sameLevels =
    parts.length === expected.length &&
    parts.every((part, index) => part === expected[index]);
  if (!sameLevels || parts.some(isBlank)) {
    return undefined;
  }
  return cleaned;
}

function controlCharError(name: string): DeckNameValidationError | undefined {
  const parts = name.split(DECK_SEPARATOR);
  for (const [index, part] of parts.entries()) {
    const control = CONTROL_CHAR.exec(part)?.[0];
    if (control === undefined) {
      continue;
    }
    const suggestion = suggestedName(name);
    const hint =
      suggestion !== undefined
        ? "Deck names cannot contain tabs, line breaks or other control " +
          `characters; without them this name is "${suggestion}"`
        : "Deck names cannot contain tabs, line breaks or other control " +
          "characters, U+0000-U+001F and U+007F; removing them from this name " +
          "leaves it blank, empties a level or changes where its levels split, " +
          "so it does not show which deck was meant";
    const code = control
      .codePointAt(0)!
      .toString(16)
      .toUpperCase()
      .padStart(4, "0");
    return new DeckNameValidationError(
      `Deck name level ${index + 1} of ${parts.length} contains control ` +
        `character U+${code}`,
      hint,
      name,
    );
  }
  return undefined;
}

/**
 * Checks the structure of `name`; the depth limit for new decks is
 * {@link validateNewDeckDepth}.
 *
 * @throws {DeckNameValidationError} If the name contains an ASCII control
 *   character, is blank, or any level is empty or whitespace-only (checked in
 *   that order).
 */
export function validateDeckName(name: string): void {
  const controlError = controlCharError(name);
  if (controlError) {
    throw controlError;
  }

  if (isBlank(name)) {
    throw new DeckNameValidationError(
      "Deck name cannot be empty",
      "A deck name is required, e.g. 'Spanish' or 'Spanish::Verbs'",
      name,
    );
  }

  const parts = name.split(DECK_SEPARATOR);
  const emptyIndex = parts.findIndex(isBlank);
  if (emptyIndex !== -1) {
    throw new DeckNameValidationError(
      `Deck name level ${emptyIndex + 1} of ${parts.length} is empty`,
      `Every level between "${DECK_SEPARATOR}" separators needs a name, ` +
        "e.g. 'Spanish::Verbs', not 'Spanish::::Verbs'",
      name,
    );
  }
}

/** Number of `::`-separated levels in `name`. */
export function deckDepth(name: string): number {
  return name.split(DECK_SEPARATOR).length;
}

/**
 * Rejects a deck that would be created with more than {@link MAX_DECK_DEPTH}
 * levels.
 *
 * @throws {DeckNameValidationError} If `name` has more than
 *   {@link MAX_DECK_DEPTH} levels.
 */
export function validateNewDeckDepth(name: string): void {
  const levels = deckDepth(name);
  if (levels > MAX_DECK_DEPTH) {
    throw new DeckNameValidationError(
      `Deck name has ${levels} levels; a new deck can have at most ${MAX_DECK_DEPTH}`,
      "No deck with this name exists, and a deck that has to be created can " +
        `have at most ${MAX_DECK_DEPTH} "${DECK_SEPARATOR}"-separated levels ` +
        `(given: ${levels}). An existing deck of any depth can be used`,
      name,
    );
  }
}

/**
 * The full name of every deck from the top level down to `name`, e.g.
 * `["A", "A::B", "A::B::C"]` for `"A::B::C"`.
 */
export function deckPath(name: string): string[] {
  const parts = name.split(DECK_SEPARATOR);
  return parts.map((_, index) =>
    parts.slice(0, index + 1).join(DECK_SEPARATOR),
  );
}

/**
 * Approximates how Anki stores a deck name: each level is NFC-normalized and
 * stripped of surrounding whitespace and colons. Assumes a name that passed
 * {@link validateDeckName}, so there are no control characters to strip.
 */
export function normalizeDeckName(name: string): string {
  return name
    .split(DECK_SEPARATOR)
    .map((part) => part.normalize("NFC").replace(TRIMMED, ""))
    .join(DECK_SEPARATOR);
}

/** Comparison key for deck names: the normalized name, ignoring case. */
function deckNameKey(name: string): string {
  return normalizeDeckName(name).toLowerCase();
}

/**
 * The deck in `decks` (a `deckNamesAndIds` result) that Anki would treat as
 * `name`. Matches case-insensitively, as Anki does; `toLowerCase` only
 * approximates Anki's Unicode case folding.
 */
export function findExistingDeck(
  decks: Record<string, number>,
  name: string,
): ExistingDeck | undefined {
  const key = deckNameKey(name);
  return Object.entries(decks).find(
    ([existingName]) => deckNameKey(existingName) === key,
  );
}

/**
 * For a name that passed {@link validateDeckName}: the existing deck it names,
 * or `undefined` once the depth limit for a new deck has been checked.
 *
 * @throws {DeckNameValidationError} From {@link validateNewDeckDepth} when no
 *   deck with this name exists.
 */
export function resolveDeckTarget(
  name: string,
  decks: Record<string, number>,
): ExistingDeck | undefined {
  const existing = findExistingDeck(decks, name);
  if (existing) {
    return existing;
  }
  validateNewDeckDepth(name);
  return undefined;
}
