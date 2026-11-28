import { Test, TestingModule } from "@nestjs/testing";
import { Reflector } from "@nestjs/core";
import { MCP_TOOL_METADATA_KEY } from "@rekog/mcp-nest";
import { z } from "zod";
import { CreateDeckTool } from "../create-deck.tool";
import {
  AnkiConnectClient,
  ReadOnlyModeError,
} from "@/mcp/clients/anki-connect.client";
import { READ_ONLY_HINT } from "@/mcp/utils/anki.utils";
import { parseToolResult } from "@/test-fixtures/test-helpers";

jest.mock("@/mcp/clients/anki-connect.client");

// The tool method is called directly, so mcp-nest never applies the
// decorator's outputSchema; check success results against it here.
function expectMatchesOutputSchema(result: unknown): void {
  const { outputSchema } = new Reflector().get<{ outputSchema: z.ZodType }>(
    MCP_TOOL_METADATA_KEY,
    CreateDeckTool.prototype.execute,
  );
  expect(outputSchema.safeParse(result).success).toBe(true);
}

function levels(count: number): string {
  return Array.from({ length: count }, (_, i) => `L${i + 1}`).join("::");
}

function deckPath(name: string): string[] {
  const parts = name.split("::");
  return parts.map((_, i) => parts.slice(0, i + 1).join("::"));
}

function withAncestors(name: string, firstId = 100): Record<string, number> {
  return Object.fromEntries(
    deckPath(name).map((deck, index) => [deck, firstId + index]),
  );
}

describe("CreateDeckTool", () => {
  let tool: CreateDeckTool;
  let ankiClient: jest.Mocked<AnkiConnectClient>;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [CreateDeckTool, AnkiConnectClient],
    }).compile();

    tool = module.get<CreateDeckTool>(CreateDeckTool);
    ankiClient = module.get(
      AnkiConnectClient,
    ) as jest.Mocked<AnkiConnectClient>;
    jest.clearAllMocks();
  });

  describe("created decks", () => {
    it("creates a single-level deck", async () => {
      const deckName = "Spanish Vocabulary";
      const deckId = 1651445861967;

      ankiClient.invoke
        .mockResolvedValueOnce({ Default: 1 }) // deckNamesAndIds
        .mockResolvedValueOnce(deckId) // createDeck
        .mockResolvedValueOnce({ Default: 1, [deckName]: deckId }); // read-back

      const rawResult = await tool.execute({ deckName });
      const result = parseToolResult(rawResult);

      expect(result).toEqual({
        success: true,
        deckId,
        deckName,
        created: true,
        decks: [deckName],
        depth: 1,
        createdParentDecks: [],
        message: `Successfully created deck "${deckName}"`,
      });
      expect(result).not.toHaveProperty("exists");
      expectMatchesOutputSchema(rawResult);
      expect(ankiClient.invoke).toHaveBeenNthCalledWith(1, "deckNamesAndIds");
      expect(ankiClient.invoke).toHaveBeenNthCalledWith(2, "createDeck", {
        deck: deckName,
      });
      expect(ankiClient.invoke).toHaveBeenNthCalledWith(3, "deckNamesAndIds");
      expect(ankiClient.invoke).toHaveBeenCalledTimes(3);
    });

    it("creates a 2-level deck and its new parent", async () => {
      const deckName = "Languages::Spanish";
      const deckId = 1651445861971;

      ankiClient.invoke
        .mockResolvedValueOnce({})
        .mockResolvedValueOnce(deckId)
        .mockResolvedValueOnce({ Languages: 20, [deckName]: deckId });

      const result = parseToolResult(await tool.execute({ deckName }));

      expect(result).toEqual({
        success: true,
        deckId,
        deckName,
        created: true,
        decks: ["Languages", deckName],
        depth: 2,
        createdParentDecks: ["Languages"],
        message:
          'Successfully created deck "Languages::Spanish" and parent deck "Languages"',
      });
    });

    it("creates a 4-level deck and all its ancestors on an empty collection", async () => {
      const deckName = "A::B::C::D";
      const deckId = 1651445862000;

      ankiClient.invoke
        .mockResolvedValueOnce({})
        .mockResolvedValueOnce(deckId)
        .mockResolvedValueOnce({
          A: 1,
          "A::B": 2,
          "A::B::C": 3,
          [deckName]: deckId,
        });

      const rawResult = await tool.execute({ deckName });
      const result = parseToolResult(rawResult);

      expect(result).toEqual({
        success: true,
        deckId,
        deckName,
        created: true,
        decks: ["A", "A::B", "A::B::C", "A::B::C::D"],
        depth: 4,
        createdParentDecks: ["A", "A::B", "A::B::C"],
        message:
          'Successfully created deck "A::B::C::D" and parent decks "A", "A::B", "A::B::C"',
      });
      expectMatchesOutputSchema(rawResult);
    });

    it("creates a 4-level deck under an existing top-level deck", async () => {
      const deckName = "A::B::C::D";
      const deckId = 1651445862001;

      ankiClient.invoke
        .mockResolvedValueOnce({ A: 1 })
        .mockResolvedValueOnce(deckId)
        .mockResolvedValueOnce({
          A: 1,
          "A::B": 2,
          "A::B::C": 3,
          [deckName]: deckId,
        });

      const result = parseToolResult(await tool.execute({ deckName }));

      expect(result.decks).toEqual(["A", "A::B", "A::B::C", "A::B::C::D"]);
      expect(result.depth).toBe(4);
      expect(result.createdParentDecks).toEqual(["A::B", "A::B::C"]);
      expect(result.message).toBe(
        'Successfully created deck "A::B::C::D" and parent decks "A::B", "A::B::C"',
      );
    });

    it("reports only the ancestors that did not exist, top-down", async () => {
      const deckName = "A::B::C::D::E";
      const deckId = 1651445862002;

      ankiClient.invoke
        .mockResolvedValueOnce({ A: 1, "A::B": 2, Other: 9 })
        .mockResolvedValueOnce(deckId)
        .mockResolvedValueOnce({
          A: 1,
          "A::B": 2,
          "A::B::C": 3,
          "A::B::C::D": 4,
          [deckName]: deckId,
          Other: 9,
        });

      const result = parseToolResult(await tool.execute({ deckName }));

      expect(result.decks).toEqual(deckPath(deckName));
      expect(result.depth).toBe(5);
      expect(result.createdParentDecks).toEqual(["A::B::C", "A::B::C::D"]);
      expect(result.message).toBe(
        'Successfully created deck "A::B::C::D::E" and parent decks "A::B::C", "A::B::C::D"',
      );
    });

    it("creates a 3-level deck whose ancestors all exist", async () => {
      const deckName =
        "USMLE::Female Reproductive System & Breast::Breast disorders";
      const deckId = 1651445861999;

      ankiClient.invoke
        .mockResolvedValueOnce({
          USMLE: 1,
          "USMLE::Female Reproductive System & Breast": 2,
        })
        .mockResolvedValueOnce(deckId)
        .mockResolvedValueOnce({
          USMLE: 1,
          "USMLE::Female Reproductive System & Breast": 2,
          [deckName]: deckId,
        });

      const result = parseToolResult(await tool.execute({ deckName }));

      expect(result.created).toBe(true);
      expect(result.deckName).toBe(deckName);
      expect(result.depth).toBe(3);
      expect(result.createdParentDecks).toEqual([]);
      expect(result.message).toBe(`Successfully created deck "${deckName}"`);
      expect(ankiClient.invoke).toHaveBeenNthCalledWith(2, "createDeck", {
        deck: deckName,
      });
    });

    it("uses the stored spelling of an existing ancestor in every field", async () => {
      const deckId = 1651445861973;

      ankiClient.invoke
        .mockResolvedValueOnce({ Lang: 10, "Lang::Spanish": 11 })
        .mockResolvedValueOnce(deckId)
        .mockResolvedValueOnce({
          Lang: 10,
          "Lang::Spanish": 11,
          "Lang::Spanish::Verbs": 12,
          "Lang::Spanish::Verbs::Irregular": deckId,
        });

      const result = parseToolResult(
        await tool.execute({ deckName: "lang::SPANISH::Verbs::Irregular" }),
      );

      expect(result.deckName).toBe("Lang::Spanish::Verbs::Irregular");
      expect(result.decks).toEqual([
        "Lang",
        "Lang::Spanish",
        "Lang::Spanish::Verbs",
        "Lang::Spanish::Verbs::Irregular",
      ]);
      expect(result.createdParentDecks).toEqual(["Lang::Spanish::Verbs"]);
      expect(result.message).toBe(
        'Successfully created deck "Lang::Spanish::Verbs::Irregular" and parent deck "Lang::Spanish::Verbs"',
      );
      expect(ankiClient.invoke).toHaveBeenCalledWith("createDeck", {
        deck: "lang::SPANISH::Verbs::Irregular",
      });
    });

    it("reports the ancestor Anki matched under Unicode case folding, from the stored name", async () => {
      const deckId = 1651445861974;

      ankiClient.invoke
        .mockResolvedValueOnce({ Straße: 55 }) // no toLowerCase match
        .mockResolvedValueOnce(deckId)
        .mockResolvedValueOnce({ Straße: 55, "Straße::Kind": deckId });

      const result = parseToolResult(
        await tool.execute({ deckName: "STRASSE::Kind" }),
      );

      expect(result.created).toBe(true);
      expect(result.deckName).toBe("Straße::Kind");
      expect(result.decks).toEqual(["Straße", "Straße::Kind"]);
      expect(result.createdParentDecks).toEqual([]);
      expect(result.message).toBe('Successfully created deck "Straße::Kind"');
      expect(ankiClient.invoke).toHaveBeenCalledTimes(3);
    });

    it("sends whitespace-padded input to createDeck unchanged and reports the stored name", async () => {
      const deckId = 1651445861980;

      ankiClient.invoke
        .mockResolvedValueOnce({})
        .mockResolvedValueOnce(deckId)
        .mockResolvedValueOnce({ Languages: 30, "Languages::Spanish": deckId });

      const result = parseToolResult(
        await tool.execute({ deckName: "  Languages  ::  Spanish  " }),
      );

      expect(result.deckName).toBe("Languages::Spanish");
      expect(result.decks).toEqual(["Languages", "Languages::Spanish"]);
      expect(result.createdParentDecks).toEqual(["Languages"]);
      expect(ankiClient.invoke).toHaveBeenCalledWith("createDeck", {
        deck: "  Languages  ::  Spanish  ",
      });
    });

    it("reports the stored name for a colon-wrapped single-level name", async () => {
      ankiClient.invoke
        .mockResolvedValueOnce({})
        .mockResolvedValueOnce(321)
        .mockResolvedValueOnce({ Foo: 321 });

      const result = parseToolResult(await tool.execute({ deckName: ":Foo:" }));

      expect(result.deckName).toBe("Foo");
      expect(result.decks).toEqual(["Foo"]);
      expect(ankiClient.invoke).toHaveBeenCalledWith("createDeck", {
        deck: ":Foo:",
      });
    });
  });

  describe("existing decks", () => {
    it("reports an existing deck as not created without calling createDeck", async () => {
      const deckName = "Existing Deck";

      ankiClient.invoke.mockResolvedValueOnce({
        [deckName]: 42,
        "Other Deck": 43,
      });

      const rawResult = await tool.execute({ deckName });
      const result = parseToolResult(rawResult);

      expect(rawResult).not.toHaveProperty("isError", true);
      expect(result).toEqual({
        success: true,
        deckId: 42,
        deckName,
        created: false,
        exists: true,
        decks: [deckName],
        depth: 1,
        createdParentDecks: [],
        message: 'Deck "Existing Deck" already exists',
      });
      expectMatchesOutputSchema(rawResult);
      expect(ankiClient.invoke).toHaveBeenCalledTimes(1);
    });

    it("matches an existing nested deck case-insensitively and reports its stored spelling", async () => {
      ankiClient.invoke.mockResolvedValueOnce({ "Lang::Spanish::Vocab": 42 });

      const result = parseToolResult(
        await tool.execute({ deckName: "lang::spanish::vocab" }),
      );

      expect(result).toEqual({
        success: true,
        deckId: 42,
        deckName: "Lang::Spanish::Vocab",
        created: false,
        exists: true,
        decks: ["Lang", "Lang::Spanish", "Lang::Spanish::Vocab"],
        depth: 3,
        createdParentDecks: [],
        message: 'Deck "Lang::Spanish::Vocab" already exists',
      });
      expect(ankiClient.invoke).toHaveBeenCalledTimes(1);
    });

    it.each([
      ["  spanish ", { Spanish: 9 }, "Spanish"],
      [":foo:", { Foo: 7 }, "Foo"],
    ])(
      "matches %p against an existing deck after trimming",
      async (deckName, decks, stored) => {
        ankiClient.invoke.mockResolvedValueOnce(decks);

        const result = parseToolResult(await tool.execute({ deckName }));

        expect(result.created).toBe(false);
        expect(result.exists).toBe(true);
        expect(result.deckName).toBe(stored);
        expect(ankiClient.invoke).toHaveBeenCalledTimes(1);
      },
    );

    it("matches a decomposed input against a precomposed stored name (NFC)", async () => {
      // Built from code points so editor normalisation cannot merge them.
      const stored = `Caf${String.fromCodePoint(0xe9)}`;
      const decomposed = `Cafe${String.fromCodePoint(0x301)}`;
      ankiClient.invoke.mockResolvedValueOnce({ [stored]: 21 });

      const result = parseToolResult(
        await tool.execute({ deckName: decomposed }),
      );

      expect(result).toEqual({
        success: true,
        deckId: 21,
        deckName: stored,
        created: false,
        exists: true,
        decks: [stored],
        depth: 1,
        createdParentDecks: [],
        message: `Deck "${stored}" already exists`,
      });
      expect(ankiClient.invoke).toHaveBeenCalledTimes(1);
    });

    it("reports an existing deck when createDeck returns an id the lookup already had", async () => {
      // The name lookup misses (case folding beyond toLowerCase), but
      // AnkiConnect returns the id of the deck that already exists.
      ankiClient.invoke
        .mockResolvedValueOnce({ "Straße::Kind": 55, Straße: 54 })
        .mockResolvedValueOnce(55);

      const result = parseToolResult(
        await tool.execute({ deckName: "STRASSE::Kind" }),
      );

      expect(result).toEqual({
        success: true,
        deckId: 55,
        deckName: "Straße::Kind",
        created: false,
        exists: true,
        decks: ["Straße", "Straße::Kind"],
        depth: 2,
        createdParentDecks: [],
        message: 'Deck "Straße::Kind" already exists',
      });
      expect(ankiClient.invoke).toHaveBeenCalledTimes(2);
    });

    it("does not call the write action for an existing deck in read-only mode", async () => {
      ankiClient.invoke.mockResolvedValueOnce({ "Read Only Deck": 5 });

      const result = parseToolResult(
        await tool.execute({ deckName: "read only deck" }),
      );

      expect(result.success).toBe(true);
      expect(result.created).toBe(false);
      expect(result.deckName).toBe("Read Only Deck");
      expect(ankiClient.invoke).toHaveBeenCalledTimes(1);
    });
  });

  describe("read-back fallback", () => {
    it("falls back to the normalized input when the read-back fails", async () => {
      ankiClient.invoke
        .mockResolvedValueOnce({})
        .mockResolvedValueOnce(321)
        .mockRejectedValueOnce(new Error("deckNamesAndIds failed"));

      const rawResult = await tool.execute({ deckName: " A :: B :: C: " });
      const result = parseToolResult(rawResult);

      expect(rawResult).not.toHaveProperty("isError", true);
      expect(result).toEqual({
        success: true,
        deckId: 321,
        deckName: "A::B::C",
        created: true,
        decks: ["A", "A::B", "A::B::C"],
        depth: 3,
        createdParentDecks: ["A", "A::B"],
        message:
          'Successfully created deck "A::B::C" and parent decks "A", "A::B"',
      });
      expectMatchesOutputSchema(rawResult);
    });

    it("spells existing ancestors as stored when the read-back fails", async () => {
      ankiClient.invoke
        .mockResolvedValueOnce({ Lang: 1, "Lang::Spanish": 2 })
        .mockResolvedValueOnce(3)
        .mockRejectedValueOnce(new Error("lookup failed"));

      const result = parseToolResult(
        await tool.execute({ deckName: "lang::SPANISH:: Vocab " }),
      );

      expect(result.deckName).toBe("Lang::Spanish::Vocab");
      expect(result.decks).toEqual([
        "Lang",
        "Lang::Spanish",
        "Lang::Spanish::Vocab",
      ]);
      expect(result.createdParentDecks).toEqual([]);
      expect(result.message).toBe(
        'Successfully created deck "Lang::Spanish::Vocab"',
      );
    });

    it("spells only the existing higher ancestor as stored when the read-back fails", async () => {
      ankiClient.invoke
        .mockResolvedValueOnce({ Lang: 1 })
        .mockResolvedValueOnce(4)
        .mockRejectedValueOnce(new Error("lookup failed"));

      const result = parseToolResult(
        await tool.execute({ deckName: "LANG::spanish::Vocab" }),
      );

      expect(result.deckName).toBe("Lang::spanish::Vocab");
      expect(result.decks).toEqual([
        "Lang",
        "Lang::spanish",
        "Lang::spanish::Vocab",
      ]);
      expect(result.createdParentDecks).toEqual(["Lang::spanish"]);
      expect(result.message).toBe(
        'Successfully created deck "Lang::spanish::Vocab" and parent deck "Lang::spanish"',
      );
    });

    it("falls back to the normalized input when the read-back lacks the new id", async () => {
      ankiClient.invoke
        .mockResolvedValueOnce({})
        .mockResolvedValueOnce(5)
        .mockResolvedValueOnce({ Default: 1 });

      const result = parseToolResult(
        await tool.execute({ deckName: "STRASSE::Kind" }),
      );

      expect(result.created).toBe(true);
      expect(result.deckName).toBe("STRASSE::Kind");
      expect(result.decks).toEqual(["STRASSE", "STRASSE::Kind"]);
      expect(result.createdParentDecks).toEqual(["STRASSE"]);
    });
  });

  describe("depth limit", () => {
    it("rejects a new 11-level deck without creating anything", async () => {
      const deckName = levels(11);
      ankiClient.invoke.mockResolvedValueOnce({ Default: 1 });

      const rawResult = await tool.execute({ deckName });
      const result = parseToolResult(rawResult);

      expect(rawResult).toHaveProperty("isError", true);
      expect(result).toEqual({
        success: false,
        error: "Deck name has 11 levels; a new deck can have at most 10",
        action: "createDeck",
        hint: 'No deck with this name exists, and a deck that has to be created can have at most 10 "::"-separated levels (given: 11). An existing deck of any depth can be used',
        deckName,
      });
      expect(ankiClient.invoke).toHaveBeenCalledTimes(1);
      expect(ankiClient.invoke).not.toHaveBeenCalledWith(
        "createDeck",
        expect.anything(),
      );
    });

    it("rejects a new 11-level deck even when its 10-level parent exists", async () => {
      const parent = levels(10);
      ankiClient.invoke.mockResolvedValueOnce(withAncestors(parent));

      const result = parseToolResult(
        await tool.execute({ deckName: `${parent}::L11` }),
      );

      expect(result.success).toBe(false);
      expect(result.error).toContain("11 levels");
      expect(ankiClient.invoke).toHaveBeenCalledTimes(1);
    });

    it("creates a new 10-level deck", async () => {
      const deckName = levels(10);
      ankiClient.invoke
        .mockResolvedValueOnce({})
        .mockResolvedValueOnce(999)
        .mockResolvedValueOnce({
          ...withAncestors(levels(9)),
          [deckName]: 999,
        });

      const result = parseToolResult(await tool.execute({ deckName }));

      expect(result.created).toBe(true);
      expect(result.depth).toBe(10);
      expect(result.decks).toEqual(deckPath(deckName));
      expect(result.createdParentDecks).toEqual(deckPath(deckName).slice(0, 9));
    });

    it("reports an existing deck deeper than 10 levels, matched case-insensitively", async () => {
      const deckName = levels(12);
      const decks = withAncestors(deckName);
      ankiClient.invoke.mockResolvedValueOnce(decks);

      const result = parseToolResult(
        await tool.execute({ deckName: deckName.toLowerCase() }),
      );

      expect(result).toEqual({
        success: true,
        deckId: decks[deckName],
        deckName,
        created: false,
        exists: true,
        decks: deckPath(deckName),
        depth: 12,
        createdParentDecks: [],
        message: `Deck "${deckName}" already exists`,
      });
    });
  });

  describe("name validation", () => {
    it.each(["", "   ", ":", ":::"])(
      "rejects the blank name %p before any AnkiConnect call",
      async (deckName) => {
        const rawResult = await tool.execute({ deckName });
        const result = parseToolResult(rawResult);

        expect(rawResult).toHaveProperty("isError", true);
        expect(result).toEqual({
          success: false,
          error: "Deck name cannot be empty",
          action: "createDeck",
          hint: "A deck name is required, e.g. 'Spanish' or 'Spanish::Verbs'",
          deckName,
        });
        expect(ankiClient.invoke).not.toHaveBeenCalled();
      },
    );

    it.each([
      ["::InvalidDeck", "Deck name level 1 of 2 is empty"],
      ["Spanish::::Verbs", "Deck name level 2 of 3 is empty"],
      ["Spanish::   ::Verbs", "Deck name level 2 of 3 is empty"],
      ["Foo:::", "Deck name level 2 of 2 is empty"],
      ["A::B::C::", "Deck name level 4 of 4 is empty"],
    ])(
      "rejects %p with an empty level before any AnkiConnect call",
      async (deckName, message) => {
        const rawResult = await tool.execute({ deckName });
        const result = parseToolResult(rawResult);

        expect(rawResult).toHaveProperty("isError", true);
        expect(result.error).toBe(message);
        expect(result.hint).toBe(
          "Every level between \"::\" separators needs a name, e.g. 'Spanish::Verbs', not 'Spanish::::Verbs'",
        );
        expect(result.deckName).toBe(deckName);
        expect(ankiClient.invoke).not.toHaveBeenCalled();
      },
    );

    it("checks for empty levels before the depth limit", async () => {
      const result = parseToolResult(
        await tool.execute({ deckName: `Spanish::::Verbs::${levels(10)}` }),
      );

      expect(result.error).toBe("Deck name level 2 of 13 is empty");
      expect(ankiClient.invoke).not.toHaveBeenCalled();
    });

    it("rejects a control character and suggests the cleaned name", async () => {
      const deckName = "Fo\no::Bar";
      const rawResult = await tool.execute({ deckName });
      const result = parseToolResult(rawResult);

      expect(rawResult).toHaveProperty("isError", true);
      expect(result).toEqual({
        success: false,
        error: "Deck name level 1 of 2 contains control character U+000A",
        action: "createDeck",
        hint: 'Deck names cannot contain tabs, line breaks or other control characters; without them this name is "Foo::Bar"',
        deckName,
      });
      expect(ankiClient.invoke).not.toHaveBeenCalled();
    });

    it("rejects a control character that would change where levels split, without a suggestion", async () => {
      const result = parseToolResult(
        await tool.execute({ deckName: "Root:\x01:Child" }),
      );

      expect(result.error).toBe(
        "Deck name level 1 of 1 contains control character U+0001",
      );
      expect(result.hint).toContain("changes where its levels split");
      expect(ankiClient.invoke).not.toHaveBeenCalled();
    });

    it("rejects a control character before looking for an existing deck", async () => {
      const result = parseToolResult(
        await tool.execute({ deckName: "Foo::Ba\x1fr" }),
      );

      expect(result.success).toBe(false);
      expect(result.error).toBe(
        "Deck name level 2 of 2 contains control character U+001F",
      );
      expect(ankiClient.invoke).not.toHaveBeenCalled();
    });
  });

  describe("AnkiConnect failures", () => {
    it("does not read back the stored name when createDeck is blocked in read-only mode", async () => {
      ankiClient.invoke
        .mockResolvedValueOnce({})
        .mockRejectedValueOnce(new ReadOnlyModeError("createDeck"));

      const rawResult = await tool.execute({ deckName: "New Deck" });
      const result = parseToolResult(rawResult);

      expect(rawResult).toHaveProperty("isError", true);
      expect(result.success).toBe(false);
      expect(result.error).toContain("read-only mode");
      expect(result.hint).toBe(READ_ONLY_HINT);
      expect(ankiClient.invoke).toHaveBeenCalledTimes(2);
    });

    it("returns an error when createDeck returns no deck id", async () => {
      ankiClient.invoke.mockResolvedValueOnce({}).mockResolvedValueOnce(null);

      const rawResult = await tool.execute({ deckName: "Test Deck" });
      const result = parseToolResult(rawResult);

      expect(rawResult).toHaveProperty("isError", true);
      expect(result.success).toBe(false);
      expect(result.error).toContain("Failed to create deck - unknown error");
    });

    it("returns an error and creates nothing when the deck lookup fails", async () => {
      ankiClient.invoke.mockRejectedValueOnce(
        new Error("deckNamesAndIds failed"),
      );

      const rawResult = await tool.execute({ deckName: "Test Deck" });
      const result = parseToolResult(rawResult);

      expect(rawResult).toHaveProperty("isError", true);
      expect(result.success).toBe(false);
      expect(result.error).toContain("deckNamesAndIds failed");
      expect(result.hint).toBe(
        "This can happen when Anki is not running or the deck name is wrong",
      );
      expect(ankiClient.invoke).toHaveBeenCalledTimes(1);
    });
  });
});
