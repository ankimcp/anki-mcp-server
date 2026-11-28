import { Logger } from "@nestjs/common";
import { Payload } from "@nestjs/microservices";
import { McpController, Tool } from "@rekog/mcp-nest";
import { z } from "zod";
import { AnkiConnectClient } from "@/mcp/clients/anki-connect.client";
import { createErrorResponse } from "@/mcp/utils/anki.utils";
import {
  DECK_NAME_RULES_DOC,
  MAX_DECK_DEPTH,
} from "@/mcp/utils/deck-name.utils";
import { createDeck } from "./deckActions/actions/createDeck.action";

@McpController()
export class CreateDeckTool {
  private readonly logger = new Logger(CreateDeckTool.name);

  constructor(private readonly ankiClient: AnkiConnectClient) {}

  @Tool({
    name: "createDeck",
    description:
      "Create a new empty Anki deck, along with any parent decks that don't exist yet. " +
      `${DECK_NAME_RULES_DOC} ` +
      "Names match existing decks case-insensitively; an existing deck is reused, " +
      "never overwritten. Creates the deck only; it adds no notes or cards. " +
      "Returns success, deckId, deckName, created (false if the deck already existed), " +
      "exists (present, and true, only when it already existed), decks (full names from the " +
      "top-level deck down to this one), depth, createdParentDecks (full names of " +
      "the parent decks this call created) and message. deckName and decks use the " +
      "spelling stored in Anki: an existing deck's or parent's spelling wins over " +
      "the input's.",
    parameters: z.object({
      deckName: z
        .string()
        .describe(
          `Deck name; nest with "::", e.g. "Spanish::Verbs" (a new deck can have at most ${MAX_DECK_DEPTH} levels)`,
        ),
    }),
    outputSchema: z.object({
      success: z.boolean(),
      deckId: z.number(),
      deckName: z.string(),
      created: z.boolean(),
      exists: z.literal(true).optional(),
      decks: z.array(z.string()),
      depth: z.number().int(),
      createdParentDecks: z.array(z.string()),
      message: z.string(),
    }),
    annotations: {
      title: "Create Deck",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  })
  async execute(@Payload() params: { deckName: string }) {
    try {
      this.logger.log(`Executing createDeck: ${params.deckName}`);

      const result = await createDeck(
        { deckName: params.deckName },
        this.ankiClient,
      );

      return result;
    } catch (error) {
      this.logger.error("Failed to execute createDeck", error);
      return createErrorResponse(error, {
        action: "createDeck",
        hint: "This can happen when Anki is not running or the deck name is wrong",
      });
    }
  }
}
