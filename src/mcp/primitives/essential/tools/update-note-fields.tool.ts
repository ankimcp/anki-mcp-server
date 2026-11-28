import { Logger } from "@nestjs/common";
import { Payload } from "@nestjs/microservices";
import { McpController, Tool } from "@rekog/mcp-nest";
import { z } from "zod";
import { AnkiConnectClient } from "@/mcp/clients/anki-connect.client";
import { createErrorResponse } from "@/mcp/utils/anki.utils";
import {
  validateMediaUrl,
  validateMediaFilename,
  getMediaUrlConfigFromEnv,
} from "@/mcp/utils/media-validation.utils";

/**
 * Tool for updating fields of existing notes
 */
@McpController()
export class UpdateNoteFieldsTool {
  private readonly logger = new Logger(UpdateNoteFieldsTool.name);

  constructor(private readonly ankiClient: AnkiConnectClient) {}

  @Tool({
    name: "updateNoteFields",
    description:
      "Update the fields of an existing note. The given fields' current content is overwritten (HTML supported; the note type's CSS is not touched) and the change is not recorded in Anki's undo history. " +
      "Optional audio/picture items are downloaded from their URLs and appended to the listed fields as [sound:...] / <img> tags, so repeating a call with media appends them again unless those fields are also overwritten. " +
      "Known AnkiConnect issue: if the note is open in Anki's Browse window, the call reports success but the fields are not saved.",
    parameters: z.object({
      note: z.object({
        id: z
          .number()
          .describe(
            "The ID of the note to update. Get this from findNotes or notesInfo.",
          ),
        fields: z
          .record(z.string(), z.string())
          .describe(
            "Fields to update with new content. Only include fields you want to change. " +
              'HTML content is supported. Example: {"Front": "<b>New question</b>", "Back": "New answer"}',
          ),
        audio: z
          .array(
            z.object({
              url: z.string().describe("URL of the audio file"),
              filename: z.string().describe("Filename to save as"),
              fields: z.array(z.string()).describe("Fields to add audio to"),
            }),
          )
          .optional()
          .describe("Optional audio files to add to the note"),
        picture: z
          .array(
            z.object({
              url: z.string().describe("URL of the image"),
              filename: z.string().describe("Filename to save as"),
              fields: z.array(z.string()).describe("Fields to add image to"),
            }),
          )
          .optional()
          .describe("Optional images to add to the note"),
      }),
    }),
    outputSchema: z.object({
      success: z.boolean(),
      noteId: z.number(),
      updatedFields: z.array(z.string()),
      fieldCount: z.number(),
      modelName: z.string(),
      message: z.string(),
      cssNote: z.string(),
      warning: z.string(),
      hint: z.string(),
    }),
    annotations: {
      title: "Update Note Fields",
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
    },
  })
  async updateNoteFields(
    @Payload()
    {
      note,
    }: {
      note: {
        id: number;
        fields: Record<string, string>;
        audio?: Array<{
          url: string;
          filename: string;
          fields: string[];
        }>;
        picture?: Array<{
          url: string;
          filename: string;
          fields: string[];
        }>;
      };
    },
  ) {
    try {
      const fieldCount = Object.keys(note.fields).length;
      this.logger.log(
        `Updating ${fieldCount} field(s) for note ID: ${note.id}`,
      );

      // Validate that at least one field is being updated
      if (fieldCount === 0) {
        return createErrorResponse(new Error("No fields provided for update"), {
          noteId: note.id,
          hint: "No fields were given; an update needs at least one field",
        });
      }

      // Validate audio filenames and URLs (SSRF)
      if (note.audio) {
        const urlConfig = getMediaUrlConfigFromEnv();
        for (const audioItem of note.audio) {
          validateMediaFilename(audioItem.filename);
          const { hostname, resolvedIp } = await validateMediaUrl(
            audioItem.url,
            urlConfig,
          );
          this.logger.warn(
            `updateNoteFields audio URL validation: hostname="${hostname}", resolvedIp="${resolvedIp}"`,
          );
        }
      }

      // Validate picture filenames and URLs (SSRF)
      if (note.picture) {
        const urlConfig = getMediaUrlConfigFromEnv();
        for (const pictureItem of note.picture) {
          validateMediaFilename(pictureItem.filename);
          const { hostname, resolvedIp } = await validateMediaUrl(
            pictureItem.url,
            urlConfig,
          );
          this.logger.warn(
            `updateNoteFields picture URL validation: hostname="${hostname}", resolvedIp="${resolvedIp}"`,
          );
        }
      }

      // First, let's get the current note info to validate it exists
      const notesInfo = await this.ankiClient.invoke<any[]>("notesInfo", {
        notes: [note.id],
      });

      // AnkiConnect returns `{}` (no noteId) for an unknown note ID.
      if (typeof notesInfo?.[0]?.noteId !== "number") {
        return createErrorResponse(new Error(`Note ${note.id} not found`), {
          noteId: note.id,
          hint: "The note ID is invalid or the note has been deleted. findNotes returns valid note IDs.",
        });
      }

      const currentNote = notesInfo[0];
      const modelName = currentNote.modelName;
      const existingFields = Object.keys(currentNote.fields);

      // Validate that all provided fields exist in the model
      const invalidFields = Object.keys(note.fields).filter(
        (field) => !existingFields.includes(field),
      );

      if (invalidFields.length > 0) {
        return createErrorResponse(
          new Error(`Invalid fields for model "${modelName}"`),
          {
            noteId: note.id,
            modelName,
            invalidFields,
            validFields: existingFields,
            hint: `These fields don't exist in the "${modelName}" model. modelFieldNames lists the valid fields.`,
          },
        );
      }

      // Build the update parameters
      const updateParams: any = {
        note: {
          id: note.id,
          fields: note.fields,
        },
      };

      // Add media if provided
      if (note.audio) {
        updateParams.note.audio = note.audio;
      }
      if (note.picture) {
        updateParams.note.picture = note.picture;
      }

      // Call AnkiConnect updateNoteFields action
      await this.ankiClient.invoke<null>("updateNoteFields", updateParams);

      this.logger.log(`Successfully updated note ID: ${note.id}`);

      // Get the list of updated fields for the response
      const updatedFields = Object.keys(note.fields);

      return {
        success: true,
        noteId: note.id,
        updatedFields,
        fieldCount,
        modelName,
        message: `Successfully updated ${fieldCount} field${fieldCount === 1 ? "" : "s"} in note`,
        cssNote:
          "HTML content is preserved. Model CSS styling remains unchanged.",
        warning:
          "Changes do not persist if the note was open in Anki's browser during the update.",
        hint: "notesInfo returns the note's current field values.",
      };
    } catch (error) {
      this.logger.error("Failed to update note fields", error);

      if (error instanceof Error) {
        if (error.message.includes("not found")) {
          return createErrorResponse(error, {
            noteId: note.id,
            hint: "Note not found. It may have been deleted.",
          });
        }
        if (error.message.includes("field")) {
          return createErrorResponse(error, {
            noteId: note.id,
            providedFields: Object.keys(note.fields),
            hint: "Field names have to match exactly (case-sensitive). notesInfo shows the note's current fields.",
          });
        }
      }

      return createErrorResponse(error, {
        noteId: note.id,
        hint: "This can happen when Anki is not running. Separately, an update to a note that is open in Anki's browser does not persist",
      });
    }
  }
}
