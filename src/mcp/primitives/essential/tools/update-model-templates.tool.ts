import { Logger } from "@nestjs/common";
import { Payload } from "@nestjs/microservices";
import { McpController, Tool } from "@rekog/mcp-nest";
import { z } from "zod";
import {
  AnkiConnectClient,
  AnkiConnectError,
} from "@/mcp/clients/anki-connect.client";
import { createErrorResponse } from "@/mcp/utils/anki.utils";

const TEMPLATES_REJECTED_HINT =
  "Anki rejected the template update; the error names the problem, for example a field the note type does not have. " +
  "The note type was not changed. modelFieldNames lists its fields.";

const WRITE_NO_ANKI_ERROR_HINT =
  "The request failed without an error from Anki; the error names the cause, for example Anki not running or AnkiConnect not responding";

const GENERIC_HINT =
  "This can happen when Anki is not running or the model name is wrong";

/**
 * Tool for updating card templates of an existing model
 */
@McpController()
export class UpdateModelTemplatesTool {
  private readonly logger = new Logger(UpdateModelTemplatesTool.name);

  constructor(private readonly ankiClient: AnkiConnectClient) {}

  @Tool({
    name: "updateModelTemplates",
    description:
      "Update the card templates (Front and Back HTML) for an existing note type (model). " +
      "Each card template defines how the card's front and back sides are rendered. " +
      "The Front and Back HTML given for each named template replace the existing HTML; modelTemplates returns the current templates. " +
      "Changes apply to all cards using this model. " +
      "Anki validates every card template when the note type is saved and rejects the update if a template is invalid, for example if it cannot be parsed, references a field the note type does not have, has no field on the front, or has the same front as another template; nothing is changed in that case. " +
      "Card template names are validated against the model's existing templates (case-sensitive) — unknown or mis-cased names are rejected before any update. " +
      "An empty string cannot be used to blank a side.",
    parameters: z.object({
      modelName: z
        .string()
        .min(1)
        .describe('Name of the model to update (e.g., "Basic", "Cloze")'),
      templates: z
        .record(
          z.string(),
          z.object({
            Front: z
              .string()
              .min(1)
              .describe("HTML template for the front/question side"),
            Back: z
              .string()
              .min(1)
              .describe("HTML template for the back/answer side"),
          }),
        )
        .refine((t) => Object.keys(t).length > 0, {
          message: "At least one card template is required",
        })
        .describe(
          'Card templates keyed by card name (e.g., { "Card 1": { Front: "...", Back: "..." } }). ' +
            "modelTemplates returns the current structure in this shape.",
        ),
    }),
    outputSchema: z.object({
      success: z.boolean(),
      modelName: z.string(),
      templateCount: z.number(),
      message: z.string(),
      hint: z.string(),
    }),
    annotations: {
      title: "Update Note Type Templates",
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
  })
  async updateModelTemplates(
    @Payload()
    {
      modelName,
      templates,
    }: {
      modelName: string;
      templates: Record<string, { Front: string; Back: string }>;
    },
  ) {
    try {
      this.logger.log(`Updating templates for model: ${modelName}`);

      // Pre-flight: fetch existing templates to validate card names.
      // AnkiConnect matches templates by name (case-sensitive) and silently
      // ignores unknown names, so a typo would report success with no write.
      const existingTemplates = await this.ankiClient.invoke<Record<
        string,
        { Front: string; Back: string }
      > | null>("modelTemplates", {
        modelName,
      });

      if (!existingTemplates || Object.keys(existingTemplates).length === 0) {
        return createErrorResponse(
          new Error(`Model "${modelName}" has no templates or does not exist`),
          {
            modelName,
            hint: "Model not found. modelNames lists the available models.",
          },
        );
      }

      const existingNames = new Set(Object.keys(existingTemplates));
      const unknownNames = Object.keys(templates).filter(
        (name) => !existingNames.has(name),
      );

      if (unknownNames.length > 0) {
        const offending = unknownNames.map((name) => `"${name}"`).join(", ");
        const validNames = Object.keys(existingTemplates)
          .map((name) => `"${name}"`)
          .join(", ");
        return createErrorResponse(
          new Error(
            `Card template(s) not found in model "${modelName}": ${offending}. ` +
              `Valid templates: ${validNames}. ` +
              "modelTemplates lists the current names.",
          ),
          {
            modelName,
            hint: `Card template names are case-sensitive and must match exactly. Valid templates: ${validNames}.`,
          },
        );
      }

      const templateCount = Object.keys(templates).length;

      // The pre-flight lookup has already established that the model exists,
      // so an error in Anki's reply is about the write, not a missing model.
      // A failure without an error from Anki gets its own hint.
      try {
        await this.ankiClient.invoke("updateModelTemplates", {
          model: {
            name: modelName,
            templates,
          },
        });
      } catch (error) {
        this.logger.error(
          `Failed to write templates for model ${modelName}`,
          error,
        );
        const rejectedByAnki =
          error instanceof AnkiConnectError &&
          error.originalError !== undefined;
        return createErrorResponse(error, {
          modelName,
          hint: rejectedByAnki
            ? TEMPLATES_REJECTED_HINT
            : WRITE_NO_ANKI_ERROR_HINT,
        });
      }

      this.logger.log(
        `Successfully updated ${templateCount} templates for model: ${modelName}`,
      );

      return {
        success: true,
        modelName,
        templateCount,
        message: `Successfully updated ${templateCount} card template(s) for model "${modelName}"`,
        hint: "Template changes apply to all cards using this model.",
      };
    } catch (error) {
      this.logger.error(
        `Failed to update templates for model ${modelName}`,
        error,
      );

      // Check for model not found error
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      if (
        errorMessage.includes("not found") ||
        errorMessage.includes("does not exist") ||
        errorMessage.includes("model not found")
      ) {
        return createErrorResponse(error, {
          modelName,
          hint: "Model not found. modelNames lists the available models.",
        });
      }

      return createErrorResponse(error, {
        modelName,
        hint: GENERIC_HINT,
      });
    }
  }
}
