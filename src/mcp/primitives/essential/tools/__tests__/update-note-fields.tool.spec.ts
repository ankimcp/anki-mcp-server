import { Test, TestingModule } from "@nestjs/testing";
import { UpdateNoteFieldsTool } from "../update-note-fields.tool";
import {
  AnkiConnectClient,
  AnkiConnectError,
} from "../../../../clients/anki-connect.client";
import { mockNotes } from "../../../../../test-fixtures/mock-data";
import { parseToolResult } from "../../../../../test-fixtures/test-helpers";
import { MEDIA_FILENAME_HINT } from "@/mcp/utils/anki.utils";
import * as dns from "node:dns";

jest.mock("../../../../clients/anki-connect.client");

// Mock dns.promises.lookup for URL validation tests
jest.mock("node:dns", () => {
  const actual = jest.requireActual("node:dns");
  return {
    ...actual,
    promises: {
      ...actual.promises,
      lookup: jest.fn(),
    },
  };
});

// Cast to the `{ all: true }` overload of dns.promises.lookup, which the
// implementation uses (returns LookupAddress[] instead of a single address)
const mockLookup = dns.promises.lookup as unknown as jest.MockedFunction<
  (
    hostname: string,
    options: dns.LookupAllOptions,
  ) => Promise<dns.LookupAddress[]>
>;

describe("UpdateNoteFieldsTool", () => {
  let tool: UpdateNoteFieldsTool;
  let ankiClient: jest.Mocked<AnkiConnectClient>;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [UpdateNoteFieldsTool, AnkiConnectClient],
    }).compile();

    tool = module.get<UpdateNoteFieldsTool>(UpdateNoteFieldsTool);
    ankiClient = module.get(
      AnkiConnectClient,
    ) as jest.Mocked<AnkiConnectClient>;

    jest.clearAllMocks();

    // Default: resolve to a public IP so non-security tests aren't affected
    mockLookup.mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
  });

  describe("updateNoteFields", () => {
    it("should successfully update note fields", async () => {
      // Arrange
      const noteId = mockNotes.spanish.noteId;
      const updatedFields = {
        Front: "Que tal?",
        Back: "How are you doing?",
      };

      ankiClient.invoke
        .mockResolvedValueOnce([mockNotes.spanish]) // notesInfo call
        .mockResolvedValueOnce(null); // updateNoteFields call

      // Act
      const rawResult = await tool.updateNoteFields({
        note: {
          id: noteId,
          fields: updatedFields,
        },
      });
      const result = parseToolResult(rawResult);

      // Assert
      expect(ankiClient.invoke).toHaveBeenCalledTimes(2);
      expect(ankiClient.invoke).toHaveBeenNthCalledWith(1, "notesInfo", {
        notes: [noteId],
      });
      expect(ankiClient.invoke).toHaveBeenNthCalledWith(2, "updateNoteFields", {
        note: {
          id: noteId,
          fields: updatedFields,
        },
      });

      expect(result.success).toBe(true);
      expect(result.noteId).toBe(noteId);
      expect(result.updatedFields).toEqual(["Front", "Back"]);
      expect(result.fieldCount).toBe(2);
      expect(result.message).toContain("Successfully updated 2 fields");
    });

    it("should handle HTML content in fields", async () => {
      // Arrange
      const noteId = mockNotes.withHtml.noteId;
      const htmlFields = {
        Front: "<b>Updated</b> <em>HTML</em> content",
        Back: "<ul><li>New item</li></ul>",
      };

      ankiClient.invoke
        .mockResolvedValueOnce([mockNotes.withHtml])
        .mockResolvedValueOnce(null);

      // Act
      const rawResult = await tool.updateNoteFields({
        note: {
          id: noteId,
          fields: htmlFields,
        },
      });
      const result = parseToolResult(rawResult);

      // Assert
      expect(result.success).toBe(true);
      expect(result.cssNote).toContain("HTML content is preserved");
      expect(ankiClient.invoke).toHaveBeenNthCalledWith(2, "updateNoteFields", {
        note: {
          id: noteId,
          fields: htmlFields,
        },
      });
    });

    it("should reject update with no fields provided", async () => {
      // Arrange
      const noteId = 1234567890;

      // Act
      const rawResult = await tool.updateNoteFields({
        note: {
          id: noteId,
          fields: {},
        },
      });
      const result = parseToolResult(rawResult);

      // Assert
      expect(ankiClient.invoke).not.toHaveBeenCalled();
      expect(result.success).toBe(false);
      expect(result.error).toContain("No fields provided for update");
      expect(result.hint).toContain("an update needs at least one field");
    });

    it("should handle note not found error", async () => {
      // Arrange
      const noteId = 9999999999;
      ankiClient.invoke.mockResolvedValueOnce([{}]); // AnkiConnect's reply for an unknown note ID

      // Act
      const rawResult = await tool.updateNoteFields({
        note: {
          id: noteId,
          fields: { Front: "Test" },
        },
      });
      const result = parseToolResult(rawResult);

      // Assert
      expect(rawResult).toHaveProperty("isError", true);
      expect(result.success).toBe(false);
      expect(result.error).toBe(`Note ${noteId} not found`);
      expect(result.hint).toContain(
        "The note ID is invalid or the note has been deleted",
      );
      expect(result.hint).not.toContain("Anki is not running");
    });

    it("does not call the updateNoteFields action for a missing note", async () => {
      ankiClient.invoke.mockResolvedValueOnce([{}]);

      const rawResult = await tool.updateNoteFields({
        note: { id: 1, fields: { Front: "x" } },
      });
      const result = parseToolResult(rawResult);

      expect(result.error).toBe("Note 1 not found");
      expect(ankiClient.invoke).toHaveBeenCalledTimes(1);
      expect(ankiClient.invoke).not.toHaveBeenCalledWith(
        "updateNoteFields",
        expect.anything(),
      );
    });

    it("returns the not-found error when notesInfo returns []", async () => {
      ankiClient.invoke.mockResolvedValueOnce([]);

      const rawResult = await tool.updateNoteFields({
        note: { id: 1, fields: { Front: "x" } },
      });
      const result = parseToolResult(rawResult);

      expect(result.success).toBe(false);
      expect(result.error).toBe("Note 1 not found");
      expect(ankiClient.invoke).not.toHaveBeenCalledWith(
        "updateNoteFields",
        expect.anything(),
      );
    });

    it("returns the not-found error when notesInfo returns [null]", async () => {
      ankiClient.invoke.mockResolvedValueOnce([null]);

      const rawResult = await tool.updateNoteFields({
        note: { id: 1, fields: { Front: "x" } },
      });
      const result = parseToolResult(rawResult);

      expect(result.success).toBe(false);
      expect(result.error).toBe("Note 1 not found");
      expect(ankiClient.invoke).not.toHaveBeenCalledWith(
        "updateNoteFields",
        expect.anything(),
      );
    });

    it("should validate fields exist in the model", async () => {
      // Arrange
      const noteId = mockNotes.spanish.noteId;
      const invalidFields = {
        InvalidField: "Some value",
        AnotherInvalid: "Another value",
      };

      ankiClient.invoke.mockResolvedValueOnce([mockNotes.spanish]);

      // Act
      const rawResult = await tool.updateNoteFields({
        note: {
          id: noteId,
          fields: invalidFields,
        },
      });
      const result = parseToolResult(rawResult);

      // Assert
      expect(result.success).toBe(false);
      expect(result.error).toContain("Invalid fields for model");
      expect(result.invalidFields).toEqual(["InvalidField", "AnotherInvalid"]);
      expect(result.validFields).toEqual(["Front", "Back"]);
      expect(result.hint).toContain(
        'These fields don\'t exist in the "Basic" model',
      );
    });

    it("should handle partial field updates", async () => {
      // Arrange
      const noteId = mockNotes.spanish.noteId;
      const partialUpdate = {
        Back: "Updated answer only",
      };

      ankiClient.invoke
        .mockResolvedValueOnce([mockNotes.spanish])
        .mockResolvedValueOnce(null);

      // Act
      const rawResult = await tool.updateNoteFields({
        note: {
          id: noteId,
          fields: partialUpdate,
        },
      });
      const result = parseToolResult(rawResult);

      // Assert
      expect(result.success).toBe(true);
      expect(result.updatedFields).toEqual(["Back"]);
      expect(result.fieldCount).toBe(1);
      expect(result.message).toContain("Successfully updated 1 field");
    });

    it("should handle media attachments", async () => {
      // Arrange
      const noteId = mockNotes.spanish.noteId;
      const noteWithMedia = {
        id: noteId,
        fields: { Front: "Test with audio" },
        audio: [
          {
            url: "https://example.com/audio.mp3",
            filename: "pronunciation.mp3",
            fields: ["Front"],
          },
        ],
        picture: [
          {
            url: "https://example.com/image.jpg",
            filename: "illustration.jpg",
            fields: ["Back"],
          },
        ],
      };

      ankiClient.invoke
        .mockResolvedValueOnce([mockNotes.spanish])
        .mockResolvedValueOnce(null);

      // Act
      const rawResult = await tool.updateNoteFields({ note: noteWithMedia });
      const result = parseToolResult(rawResult);

      // Assert
      expect(ankiClient.invoke).toHaveBeenNthCalledWith(2, "updateNoteFields", {
        note: noteWithMedia,
      });
      expect(result.success).toBe(true);
    });

    it("should warn about browser conflicts", async () => {
      // Arrange
      const noteId = mockNotes.spanish.noteId;
      ankiClient.invoke
        .mockResolvedValueOnce([mockNotes.spanish])
        .mockResolvedValueOnce(null);

      // Act
      const rawResult = await tool.updateNoteFields({
        note: {
          id: noteId,
          fields: { Front: "Updated" },
        },
      });
      const result = parseToolResult(rawResult);

      // Assert
      expect(result.warning).toContain("Changes do not persist");
      expect(result.warning).toContain("the note was open in Anki's browser");
    });

    it("should handle network errors", async () => {
      // Arrange
      ankiClient.invoke.mockRejectedValueOnce(new Error("fetch failed"));

      // Act
      const rawResult = await tool.updateNoteFields({
        note: {
          id: 123,
          fields: { Front: "Test" },
        },
      });
      const result = parseToolResult(rawResult);

      // Assert
      expect(result.success).toBe(false);
      expect(result.error).toContain("fetch failed");
      expect(result.hint).toContain("Anki is not running");
    });

    it("should handle AnkiConnect field errors", async () => {
      // Arrange
      const noteId = mockNotes.spanish.noteId;
      ankiClient.invoke
        .mockResolvedValueOnce([mockNotes.spanish])
        .mockRejectedValueOnce(
          new AnkiConnectError("field not found", "updateNoteFields"),
        );

      // Act
      const rawResult = await tool.updateNoteFields({
        note: {
          id: noteId,
          fields: { Front: "Test" },
        },
      });
      const result = parseToolResult(rawResult);

      // Assert
      expect(result.success).toBe(false);
      expect(result.error).toContain("field");
      // The hint changes based on whether we get Note not found or field error
      expect(result.hint).toBeDefined();
    });

    it("should preserve model name in response", async () => {
      // Arrange
      ankiClient.invoke
        .mockResolvedValueOnce([mockNotes.japanese])
        .mockResolvedValueOnce(null);

      // Act
      const rawResult = await tool.updateNoteFields({
        note: {
          id: mockNotes.japanese.noteId,
          fields: { Front: "Updated" },
        },
      });
      const result = parseToolResult(rawResult);

      // Assert
      expect(result.modelName).toBe("Basic (and reversed card)");
    });
  });

  // ── Security guards ────────────────────────────────────────────────────────
  // These tests verify that validateMediaUrl from media-validation.utils
  // is actually called for audio and picture URL fields during note updates.

  describe("security guards", () => {
    describe("audio URL validation", () => {
      it("should reject file:// URLs in audio[].url", async () => {
        const rawResult = await tool.updateNoteFields({
          note: {
            id: mockNotes.spanish.noteId,
            fields: { Front: "Test" },
            audio: [
              {
                url: "file:///etc/passwd",
                filename: "evil.mp3",
                fields: ["Front"],
              },
            ],
          },
        });
        const result = parseToolResult(rawResult);

        expect(result.success).toBe(false);
        expect(result.error).toContain('URL scheme "file" is not allowed');
        // Should fail before reaching AnkiConnect
        expect(ankiClient.invoke).not.toHaveBeenCalled();
      });

      it("should reject private IP URLs in audio[].url", async () => {
        mockLookup.mockResolvedValueOnce([
          { address: "192.168.1.50", family: 4 },
        ]);

        const rawResult = await tool.updateNoteFields({
          note: {
            id: mockNotes.spanish.noteId,
            fields: { Front: "Test" },
            audio: [
              {
                url: "https://internal.corp/secret.mp3",
                filename: "audio.mp3",
                fields: ["Front"],
              },
            ],
          },
        });
        const result = parseToolResult(rawResult);

        expect(result.success).toBe(false);
        expect(result.error).toContain(
          "requests to private/internal networks are not allowed",
        );
        expect(ankiClient.invoke).not.toHaveBeenCalled();
      });

      it("should allow public URLs in audio[].url", async () => {
        mockLookup.mockResolvedValueOnce([
          { address: "93.184.216.34", family: 4 },
        ]);

        ankiClient.invoke
          .mockResolvedValueOnce([mockNotes.spanish]) // notesInfo
          .mockResolvedValueOnce(null); // updateNoteFields

        const rawResult = await tool.updateNoteFields({
          note: {
            id: mockNotes.spanish.noteId,
            fields: { Front: "Test" },
            audio: [
              {
                url: "https://cdn.example.com/pronunciation.mp3",
                filename: "pronunciation.mp3",
                fields: ["Front"],
              },
            ],
          },
        });
        const result = parseToolResult(rawResult);

        expect(result.success).toBe(true);
        expect(ankiClient.invoke).toHaveBeenCalledTimes(2);
      });

      it("rejects if any audio URL in array is malicious", async () => {
        // First lookup returns public IP, second returns private
        mockLookup
          .mockResolvedValueOnce([{ address: "93.184.216.34", family: 4 }])
          .mockResolvedValueOnce([{ address: "192.168.1.1", family: 4 }]);

        const result = await tool.updateNoteFields({
          note: {
            id: 1234567890,
            fields: { Front: "test" },
            audio: [
              {
                url: "https://safe.com/audio1.mp3",
                filename: "safe.mp3",
                fields: ["Front"],
              },
              {
                url: "http://evil.internal/steal.mp3",
                filename: "evil.mp3",
                fields: ["Back"],
              },
            ],
          },
        });

        expect(result).toHaveProperty("isError", true);
        expect(ankiClient.invoke).not.toHaveBeenCalledWith(
          "updateNoteFields",
          expect.anything(),
        );
      });
    });

    describe("picture URL validation", () => {
      it("should reject file:// URLs in picture[].url", async () => {
        const rawResult = await tool.updateNoteFields({
          note: {
            id: mockNotes.spanish.noteId,
            fields: { Front: "Test" },
            picture: [
              {
                url: "file:///etc/shadow",
                filename: "evil.jpg",
                fields: ["Back"],
              },
            ],
          },
        });
        const result = parseToolResult(rawResult);

        expect(result.success).toBe(false);
        expect(result.error).toContain('URL scheme "file" is not allowed');
        expect(ankiClient.invoke).not.toHaveBeenCalled();
      });

      it("should reject private IP URLs in picture[].url", async () => {
        mockLookup.mockResolvedValueOnce([{ address: "10.0.0.1", family: 4 }]);

        const rawResult = await tool.updateNoteFields({
          note: {
            id: mockNotes.spanish.noteId,
            fields: { Front: "Test" },
            picture: [
              {
                url: "https://admin-panel.internal/logo.png",
                filename: "image.jpg",
                fields: ["Back"],
              },
            ],
          },
        });
        const result = parseToolResult(rawResult);

        expect(result.success).toBe(false);
        expect(result.error).toContain(
          "requests to private/internal networks are not allowed",
        );
        expect(ankiClient.invoke).not.toHaveBeenCalled();
      });

      it("should allow public URLs in picture[].url", async () => {
        mockLookup.mockResolvedValueOnce([
          { address: "151.101.1.67", family: 4 },
        ]);

        ankiClient.invoke
          .mockResolvedValueOnce([mockNotes.spanish]) // notesInfo
          .mockResolvedValueOnce(null); // updateNoteFields

        const rawResult = await tool.updateNoteFields({
          note: {
            id: mockNotes.spanish.noteId,
            fields: { Front: "Test" },
            picture: [
              {
                url: "https://images.example.com/photo.jpg",
                filename: "photo.jpg",
                fields: ["Back"],
              },
            ],
          },
        });
        const result = parseToolResult(rawResult);

        expect(result.success).toBe(true);
        expect(ankiClient.invoke).toHaveBeenCalledTimes(2);
      });
    });

    describe("mixed media URL validation", () => {
      it("validates both audio and picture URLs in same request", async () => {
        // Audio URL is fine, picture URL resolves to private IP
        mockLookup
          .mockResolvedValueOnce([{ address: "93.184.216.34", family: 4 }])
          .mockResolvedValueOnce([{ address: "10.0.0.1", family: 4 }]);

        const result = await tool.updateNoteFields({
          note: {
            id: 1234567890,
            fields: { Front: "test" },
            audio: [
              {
                url: "https://safe.com/audio.mp3",
                filename: "audio.mp3",
                fields: ["Front"],
              },
            ],
            picture: [
              {
                url: "http://internal-server/secret.png",
                filename: "secret.png",
                fields: ["Back"],
              },
            ],
          },
        });

        expect(result).toHaveProperty("isError", true);
        expect(ankiClient.invoke).not.toHaveBeenCalledWith(
          "updateNoteFields",
          expect.anything(),
        );
      });
    });

    describe("media filename validation", () => {
      it("rejects an audio filename with path traversal without calling AnkiConnect", async () => {
        mockLookup.mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);

        const rawResult = await tool.updateNoteFields({
          note: {
            id: 1234567890,
            fields: { Front: "test" },
            audio: [
              {
                url: "https://safe.com/audio.mp3",
                filename: "../../evil.mp3",
                fields: ["Front"],
              },
            ],
          },
        });
        const result = parseToolResult(rawResult);

        expect(result.success).toBe(false);
        expect(result.error).toContain("Invalid media filename");
        expect(result.hint).toBe(MEDIA_FILENAME_HINT);
        expect(ankiClient.invoke).not.toHaveBeenCalled();
      });

      it("rejects a picture filename with a folder prefix", async () => {
        mockLookup.mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);

        const rawResult = await tool.updateNoteFields({
          note: {
            id: 1234567890,
            fields: { Front: "test" },
            picture: [
              {
                url: "https://safe.com/image.jpg",
                filename: "a/b.jpg",
                fields: ["Front"],
              },
            ],
          },
        });
        const result = parseToolResult(rawResult);

        expect(result.success).toBe(false);
        expect(result.error).toContain("Invalid media filename");
        expect(ankiClient.invoke).not.toHaveBeenCalled();
      });

      it("passes a plain audio filename through unchanged", async () => {
        mockLookup.mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);

        ankiClient.invoke.mockImplementation(async (action: string) => {
          if (action === "notesInfo") {
            return [
              {
                noteId: 1234567890,
                modelName: "Basic",
                fields: {
                  Front: { value: "test" },
                  Back: { value: "answer" },
                },
                tags: [],
              },
            ];
          }
          return null;
        });

        await tool.updateNoteFields({
          note: {
            id: 1234567890,
            fields: { Front: "test" },
            audio: [
              {
                url: "https://safe.com/audio.mp3",
                filename: "my..clip.mp3",
                fields: ["Front"],
              },
            ],
          },
        });

        expect(ankiClient.invoke).toHaveBeenCalledWith(
          "updateNoteFields",
          expect.objectContaining({
            note: expect.objectContaining({
              audio: expect.arrayContaining([
                expect.objectContaining({ filename: "my..clip.mp3" }),
              ]),
            }),
          }),
        );
      });
    });
  });
});
