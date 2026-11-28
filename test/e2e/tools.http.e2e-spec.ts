/**
 * E2E tests for MCP tools - HTTP Streamable transport
 *
 * Requires:
 *   - Docker container running: npm run e2e:up
 *   - HTTP server running: npm run start:prod:http
 */
import {
  callTool,
  listTools,
  setTransport,
  getTransport,
  waitForServer,
} from "./helpers";

/** Generate unique suffix to avoid duplicate conflicts */
function uniqueId(): string {
  return String(Date.now()).slice(-8);
}

describe("E2E: MCP Tools (HTTP Streamable)", () => {
  beforeAll(async () => {
    setTransport("http");
    expect(getTransport()).toBe("http");

    const ready = await waitForServer(60);
    if (!ready) {
      throw new Error("MCP server not ready after 60 seconds");
    }
  }, 70000);

  describe("Tool Discovery", () => {
    it("should return a list of tools", () => {
      const tools = listTools();
      expect(Array.isArray(tools)).toBe(true);
      expect(tools.length).toBeGreaterThan(0);
    });

    it("should have listDecks tool", () => {
      const tools = listTools();
      const toolNames = tools.map((t) => t.name);
      expect(toolNames).toContain("listDecks");
    });

    it("should have sync tool", () => {
      const tools = listTools();
      const toolNames = tools.map((t) => t.name);
      expect(toolNames).toContain("sync");
    });

    it("should have findNotes tool", () => {
      const tools = listTools();
      const toolNames = tools.map((t) => t.name);
      expect(toolNames).toContain("findNotes");
    });

    it("should have addNote tool", () => {
      const tools = listTools();
      const toolNames = tools.map((t) => t.name);
      expect(toolNames).toContain("addNote");
    });
  });

  describe("Deck Tools", () => {
    it("should list decks via listDecks", () => {
      const result = callTool("listDecks");
      expect(result).toHaveProperty("decks");
      expect(Array.isArray(result.decks)).toBe(true);
      // Default deck should always exist
      expect((result.decks as unknown[]).length).toBeGreaterThanOrEqual(1);
    });

    it("should create a simple deck via createDeck", () => {
      const deckName = `HTTP_E2E_${uniqueId()}`;
      const result = callTool("createDeck", { deckName: deckName });
      expect(result).toHaveProperty("deckId");
      expect(typeof result.deckId).toBe("number");
      expect((result.deckId as number) > 0).toBe(true);
    });

    it("should create a nested deck (2 levels) via createDeck", () => {
      const deckName = `HTTP::Nested${uniqueId()}`;
      const result = callTool("createDeck", { deckName: deckName });
      expect(result).toHaveProperty("deckId");
      expect((result.deckId as number) > 0).toBe(true);
    });

    it("should create a nested deck (3 levels) via createDeck", () => {
      const middle = `HTTP::Deep${uniqueId()}`;
      const deckName = `${middle}::Child`;
      const result = callTool("createDeck", { deckName: deckName });
      expect(result.created).toBe(true);
      expect(result.deckName).toBe(deckName);
      expect(result.decks).toEqual(["HTTP", middle, deckName]);
      expect(result.depth).toBe(3);
      expect(result.createdParentDecks).toContain(middle);
      expect(result).not.toHaveProperty("childDeck");
      expect((result.deckId as number) > 0).toBe(true);
    });

    it("should reject a new deck deeper than 10 levels via createDeck", () => {
      const root = `HTTP_Depth${uniqueId()}`;
      const levels = Array.from({ length: 10 }, (_, i) => `L${i + 2}`);
      const deckName = [root, ...levels].join("::");
      const result = callTool("createDeck", { deckName: deckName });
      expect(result.success).toBe(false);
      expect(result.error).toBe(
        "Deck name has 11 levels; a new deck can have at most 10",
      );
      const listed = callTool("listDecks");
      expect(listed.success).toBe(true);
      expect(Array.isArray(listed.decks)).toBe(true);
      expect(JSON.stringify(listed.decks)).not.toContain(root);
    });

    it("should reject an empty level via createDeck", () => {
      const root = `HTTP_Empty${uniqueId()}`;
      const result = callTool("createDeck", { deckName: `${root}::::Verbs` });
      expect(result.success).toBe(false);
      expect(result.error).toBe("Deck name level 2 of 3 is empty");
      const listed = callTool("listDecks");
      expect(listed.success).toBe(true);
      expect(Array.isArray(listed.decks)).toBe(true);
      expect(JSON.stringify(listed.decks)).not.toContain(root);
    });

    it("should reject an empty level in the target via changeDeck", () => {
      const root = `HTTP_MoveEmpty${uniqueId()}`;
      // The name is rejected before any card lookup, so no real card is needed.
      const result = callTool("changeDeck", {
        cards: [1],
        deck: `${root}::::Bad`,
      });
      expect(result.success).toBe(false);
      expect(result.error).toBe("Deck name level 2 of 3 is empty");
      const listed = callTool("listDecks");
      expect(listed.success).toBe(true);
      expect(Array.isArray(listed.decks)).toBe(true);
      expect(JSON.stringify(listed.decks)).not.toContain(root);
    });

    it("should return existing deck ID when creating duplicate via createDeck", () => {
      const deckName = `HTTP::Exist${uniqueId()}`;
      const result1 = callTool("createDeck", { deckName: deckName });
      const deckId = result1.deckId;
      expect(result1.created).toBe(true);

      const result2 = callTool("createDeck", { deckName: deckName });
      expect(result2.deckId).toBe(deckId);
      expect(result2.created).toBe(false);

      const result3 = callTool("createDeck", {
        deckName: deckName.toUpperCase(),
      });
      expect(result3.created).toBe(false);
      expect(result3.deckId).toBe(deckId);
      expect(result3.deckName).toBe(deckName);
    });
  });

  describe("Note Tools", () => {
    it("should find notes with query", () => {
      const result = callTool("findNotes", { query: "deck:*" });
      expect(result).toHaveProperty("noteIds");
      expect(Array.isArray(result.noteIds)).toBe(true);
    });

    it("should accept limit parameter", () => {
      const result = callTool("findNotes", { query: "deck:*", limit: 5 });
      expect(result).toHaveProperty("noteIds");
      expect(Array.isArray(result.noteIds)).toBe(true);
    });
  });

  describe("Model Tools", () => {
    it("should list model names", () => {
      const result = callTool("modelNames");
      expect(result).toHaveProperty("modelNames");
      expect(Array.isArray(result.modelNames)).toBe(true);
      expect((result.modelNames as string[]).length).toBeGreaterThan(0);
    });

    it("should have Basic model", () => {
      const result = callTool("modelNames");
      expect(result.modelNames as string[]).toContain("Basic");
    });
  });

  describe("Tag Tools", () => {
    it("should list all tags", () => {
      const result = callTool("getTags");
      expect(result).toHaveProperty("tags");
      expect(Array.isArray(result.tags)).toBe(true);
      expect(result).toHaveProperty("total");
    });

    it("should return tags from notes with tags", () => {
      const uid = uniqueId();
      const deckName = `HTTP::TagTest${uid}`;
      const uniqueTag = `http-e2e-tag-${uid}`;

      // Create deck and note with unique tag
      callTool("createDeck", { deckName: deckName });
      callTool("addNote", {
        deckName: deckName,
        modelName: "Basic",
        fields: {
          Front: `Tag Test Question ${uid}`,
          Back: `Tag Test Answer ${uid}`,
        },
        tags: [uniqueTag, "e2e-common"],
      });

      // Retrieve tags and verify our unique tag exists
      const result = callTool("getTags");
      expect(result.success).toBe(true);
      expect(result.tags as string[]).toContain(uniqueTag);
      expect(result.tags as string[]).toContain("e2e-common");
    });

    it("should filter tags by pattern", () => {
      const uid = uniqueId();
      const deckName = `HTTP::FilterTag${uid}`;
      const filterableTag = `http-filter-${uid}`;

      // Create note with filterable tag
      callTool("createDeck", { deckName: deckName });
      callTool("addNote", {
        deckName: deckName,
        modelName: "Basic",
        fields: {
          Front: `Filter Test ${uid}`,
          Back: `Filter Answer ${uid}`,
        },
        tags: [filterableTag],
      });

      // Filter by pattern
      const result = callTool("getTags", { pattern: `http-filter-${uid}` });
      expect(result.success).toBe(true);
      expect(result.filtered).toBe(true);
      expect(result.tags as string[]).toContain(filterableTag);
      expect((result.tags as string[]).length).toBeGreaterThanOrEqual(1);
    });

    describe("tag tools", () => {
      it("should add tags to notes", () => {
        const uid = uniqueId();
        const deckName = `HTTP::AddTags${uid}`;
        const newTag = `http-added-${uid}`;

        // Create deck and note without tags
        callTool("createDeck", { deckName: deckName });
        const addResult = callTool("addNote", {
          deckName: deckName,
          modelName: "Basic",
          fields: {
            Front: `AddTags Test ${uid}`,
            Back: `AddTags Answer ${uid}`,
          },
        });
        const noteId = addResult.noteId as number;

        // Add tags using addTags
        const result = callTool("addTags", { notes: [noteId], tags: newTag });

        expect(result.success).toBe(true);
        expect(result.notesAffected).toBe(1);
        expect(result.tagsAdded).toContain(newTag);

        // Verify tag was added via notesInfo
        const infoResult = callTool("notesInfo", { notes: [noteId] });
        const notes = infoResult.notes as Array<{ tags: string[] }>;
        expect(notes[0].tags).toContain(newTag);
      });

      it("should add multiple space-separated tags", () => {
        const uid = uniqueId();
        const deckName = `HTTP::MultiTags${uid}`;
        const tag1 = `http-multi1-${uid}`;
        const tag2 = `http-multi2-${uid}`;

        // Create deck and note
        callTool("createDeck", { deckName: deckName });
        const addResult = callTool("addNote", {
          deckName: deckName,
          modelName: "Basic",
          fields: {
            Front: `MultiTag Test ${uid}`,
            Back: `MultiTag Answer ${uid}`,
          },
        });
        const noteId = addResult.noteId as number;

        // Add multiple tags (space-separated)
        const result = callTool("addTags", {
          notes: [noteId],
          tags: `${tag1} ${tag2}`,
        });

        expect(result.success).toBe(true);
        expect(result.tagsAdded).toContain(tag1);
        expect(result.tagsAdded).toContain(tag2);

        // Verify both tags exist
        const infoResult = callTool("notesInfo", { notes: [noteId] });
        const notes = infoResult.notes as Array<{ tags: string[] }>;
        expect(notes[0].tags).toContain(tag1);
        expect(notes[0].tags).toContain(tag2);
      });

      it("should remove tags from notes", () => {
        const uid = uniqueId();
        const deckName = `HTTP::RemoveTags${uid}`;
        const tagToRemove = `http-remove-${uid}`;

        // Create deck and note with tag
        callTool("createDeck", { deckName: deckName });
        const addResult = callTool("addNote", {
          deckName: deckName,
          modelName: "Basic",
          fields: {
            Front: `RemoveTags Test ${uid}`,
            Back: `RemoveTags Answer ${uid}`,
          },
          tags: [tagToRemove],
        });
        const noteId = addResult.noteId as number;

        // Verify tag exists
        let infoResult = callTool("notesInfo", { notes: [noteId] });
        let notes = infoResult.notes as Array<{ tags: string[] }>;
        expect(notes[0].tags).toContain(tagToRemove);

        // Remove tag using removeTags
        const result = callTool("removeTags", {
          notes: [noteId],
          tags: tagToRemove,
        });

        expect(result.success).toBe(true);
        expect(result.notesAffected).toBe(1);
        expect(result.tagsRemoved).toContain(tagToRemove);

        // Verify tag was removed
        infoResult = callTool("notesInfo", { notes: [noteId] });
        notes = infoResult.notes as Array<{ tags: string[] }>;
        expect(notes[0].tags).not.toContain(tagToRemove);
      });

      it("should replace tag on notes", () => {
        const uid = uniqueId();
        const deckName = `HTTP::ReplaceTags${uid}`;
        const oldTag = `http-old-${uid}`;
        const newTag = `http-new-${uid}`;

        // Create deck and note with old tag
        callTool("createDeck", { deckName: deckName });
        const addResult = callTool("addNote", {
          deckName: deckName,
          modelName: "Basic",
          fields: {
            Front: `ReplaceTags Test ${uid}`,
            Back: `ReplaceTags Answer ${uid}`,
          },
          tags: [oldTag],
        });
        const noteId = addResult.noteId as number;

        // Replace tag using replaceTags
        const result = callTool("replaceTags", {
          notes: [noteId],
          tagToReplace: oldTag,
          replaceWithTag: newTag,
        });

        expect(result.success).toBe(true);
        expect(result.notesAffected).toBe(1);
        expect(result.tagToReplace).toBe(oldTag);
        expect(result.replaceWithTag).toBe(newTag);

        // Verify tag was replaced
        const infoResult = callTool("notesInfo", { notes: [noteId] });
        const notes = infoResult.notes as Array<{ tags: string[] }>;
        expect(notes[0].tags).not.toContain(oldTag);
        expect(notes[0].tags).toContain(newTag);
      });

      it("should clear unused tags", () => {
        // clearUnusedTags removes orphaned tags from the collection
        // We can't easily verify this in E2E, but we can ensure it executes
        const result = callTool("clearUnusedTags");

        expect(result.success).toBe(true);
        expect(result.message).toContain("Successfully cleared unused tags");
      });
    });
  });

  describe("Add Note", () => {
    it("should create a basic note", () => {
      const uid = uniqueId();
      const deckName = `HTTP::Notes${uid}`;
      callTool("createDeck", { deckName: deckName });

      const result = callTool("addNote", {
        deckName: deckName,
        modelName: "Basic",
        fields: {
          Front: `HTTP Test Question ${uid}`,
          Back: `HTTP Test Answer ${uid}`,
        },
      });

      expect(result).toHaveProperty("noteId");
      expect((result.noteId as number) > 0).toBe(true);
    });

    it("should create a note with tags", () => {
      const uid = uniqueId();
      const deckName = `HTTP::Tags${uid}`;
      callTool("createDeck", { deckName: deckName });

      const result = callTool("addNote", {
        deckName: deckName,
        modelName: "Basic",
        fields: {
          Front: `Tagged Question ${uid}`,
          Back: `Tagged Answer ${uid}`,
        },
        tags: ["e2e", "http-test"],
      });

      expect(result).toHaveProperty("noteId");
      expect((result.noteId as number) > 0).toBe(true);
    });
  });

  describe("Notes Info", () => {
    it("should get note information", () => {
      const uid = uniqueId();
      const deckName = `HTTP::Info${uid}`;
      callTool("createDeck", { deckName: deckName });

      const addResult = callTool("addNote", {
        deckName: deckName,
        modelName: "Basic",
        fields: {
          Front: `Info Front ${uid}`,
          Back: `Info Back ${uid}`,
        },
      });
      const noteId = addResult.noteId as number;

      const result = callTool("notesInfo", { notes: [noteId] });
      expect(result).toHaveProperty("notes");
      expect(Array.isArray(result.notes)).toBe(true);
      expect((result.notes as unknown[]).length).toBe(1);
    });
  });
});
