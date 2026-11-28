import { AnkiConnectClient } from "@/mcp/clients/anki-connect.client";
import {
  DECK_SEPARATOR,
  ExistingDeck,
  deckPath,
  findExistingDeck,
  normalizeDeckName,
  resolveDeckTarget,
  validateDeckName,
} from "@/mcp/utils/deck-name.utils";

/**
 * Parameters for createDeck action
 */
export interface CreateDeckParams {
  /**
   * The name of the deck to create. "::" separates nesting levels (e.g.
   * "Parent::Child::Grandchild"); every level needs a name, and a new deck can
   * have at most MAX_DECK_DEPTH levels (an existing deck of any depth is reused)
   */
  deckName: string;
}

/**
 * Result of createDeck action
 */
export interface CreateDeckResult {
  success: true;
  deckId: number;
  /** The name Anki stored: an existing deck's or ancestor's spelling wins over the input's */
  deckName: string;
  created: boolean;
  /** Present, and true, only when the deck already existed */
  exists?: true;
  /** Full name of every level from the top-level deck down to this one */
  decks: string[];
  depth: number;
  /** Full names of the ancestor decks this call created, top-down */
  createdParentDecks: string[];
  message: string;
}

/**
 * Create a new empty Anki deck
 *
 * Supports nested decks (e.g., "Japanese::JLPT::N5"); Anki creates any missing
 * ancestor decks along with the new deck. Will not overwrite existing decks.
 * Name rules and the depth limit for new decks are in `deck-name.utils.ts`.
 *
 * @throws {DeckNameValidationError} When the name breaks the deck-name rules.
 *
 * @see https://git.sr.ht/~foosoft/anki-connect#createdeck
 */
export async function createDeck(
  params: CreateDeckParams,
  client: AnkiConnectClient,
): Promise<CreateDeckResult> {
  const { deckName } = params;

  validateDeckName(deckName);

  // AnkiConnect's createDeck returns the id of an existing deck instead of
  // failing, so existence has to be checked up front.
  const existingDecks =
    await client.invoke<Record<string, number>>("deckNamesAndIds");

  const existingDeck = resolveDeckTarget(deckName, existingDecks);
  if (existingDeck) {
    return existingResult(existingDeck);
  }

  const deckId = await client.invoke<number>("createDeck", {
    deck: deckName,
  });

  if (!deckId) {
    throw new Error("Failed to create deck - unknown error");
  }

  // The name lookup only approximates Anki's case folding; an id that was
  // already in the collection means the deck existed after all.
  const existingById = Object.entries(existingDecks).find(
    ([, id]) => id === deckId,
  );
  if (existingById) {
    return existingResult(existingById);
  }

  // Anki compares deck names with full Unicode case folding, so a new deck can
  // land under an existing ancestor that the name lookup missed (e.g.
  // "STRASSE::Kind" under "Straße"). The stored name is the authority.
  const storedName = await lookupStoredName(client, deckId);
  const decks =
    storedName !== undefined
      ? deckPath(storedName)
      : resolveFallbackPath(deckName, existingDecks);
  const createdParentDecks = decks
    .slice(0, -1)
    .filter((ancestor) => !Object.hasOwn(existingDecks, ancestor));
  const resolvedName = decks[decks.length - 1];

  return {
    success: true,
    deckId,
    deckName: resolvedName,
    created: true,
    decks,
    depth: decks.length,
    createdParentDecks,
    message: createdMessage(resolvedName, createdParentDecks),
  };
}

function existingResult([
  storedName,
  storedId,
]: ExistingDeck): CreateDeckResult {
  const decks = deckPath(storedName);
  return {
    success: true,
    deckId: storedId,
    deckName: storedName,
    created: false,
    exists: true,
    decks,
    depth: decks.length,
    createdParentDecks: [],
    message: `Deck "${storedName}" already exists`,
  };
}

function createdMessage(deckName: string, createdParents: string[]): string {
  if (createdParents.length === 0) {
    return `Successfully created deck "${deckName}"`;
  }
  const noun = createdParents.length === 1 ? "parent deck" : "parent decks";
  const quoted = createdParents.map((name) => `"${name}"`).join(", ");
  return `Successfully created deck "${deckName}" and ${noun} ${quoted}`;
}

/**
 * The deck path to report when the stored name cannot be read back: the
 * normalized input, with each ancestor that matches an existing deck
 * case-insensitively spelled as stored.
 */
function resolveFallbackPath(
  deckName: string,
  existingDecks: Record<string, number>,
): string[] {
  const path: string[] = [];
  for (const part of normalizeDeckName(deckName).split(DECK_SEPARATOR)) {
    const candidate =
      path.length > 0
        ? `${path[path.length - 1]}${DECK_SEPARATOR}${part}`
        : part;
    path.push(findExistingDeck(existingDecks, candidate)?.[0] ?? candidate);
  }
  return path;
}

/**
 * The name Anki stored for a just-created deck, or undefined when the lookup
 * fails or does not list the id. The deck was created either way, so a
 * failed lookup must not turn the call into an error.
 */
async function lookupStoredName(
  client: AnkiConnectClient,
  deckId: number,
): Promise<string | undefined> {
  try {
    const decks =
      await client.invoke<Record<string, number>>("deckNamesAndIds");
    return Object.entries(decks ?? {}).find(([, id]) => id === deckId)?.[0];
  } catch {
    return undefined;
  }
}
