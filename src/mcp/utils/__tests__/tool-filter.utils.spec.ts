import { Tool } from "@rekog/mcp-nest";
import {
  DeleteNotesTool,
  ESSENTIAL_MCP_TOOLS,
  GetDueCardsTool,
  ListDecksTool,
  ReviewSessionPrompt,
  SyncTool,
  SystemInfoResource,
  TwentyRulesPrompt,
} from "@/mcp/primitives/essential";
import { GUI_MCP_TOOLS, GuiBrowseTool } from "@/mcp/primitives/gui";
import {
  filterDisabledTools,
  findDisabledToolNames,
  findUnmatchedEntries,
  getToolName,
  isToolDisabled,
  matchesToolEntry,
} from "../tool-filter.utils";

const ALL_TOOLS = [...ESSENTIAL_MCP_TOOLS, ...GUI_MCP_TOOLS];

describe("tool-filter.utils", () => {
  describe("getToolName", () => {
    it("reads the name from the @Tool method", () => {
      expect(getToolName(SyncTool)).toBe("sync");
      expect(getToolName(GetDueCardsTool)).toBe("get_due_cards");
      expect(getToolName(GuiBrowseTool)).toBe("guiBrowse");
    });

    it("returns undefined for prompt and resource classes", () => {
      expect(getToolName(ReviewSessionPrompt)).toBeUndefined();
      expect(getToolName(TwentyRulesPrompt)).toBeUndefined();
      expect(getToolName(SystemInfoResource)).toBeUndefined();
    });

    it("falls back to the method name when @Tool has no name, as mcp-nest does", () => {
      class UnnamedTool {
        @Tool({ description: "Has no explicit name" })
        unnamedMethod() {}
      }
      expect(getToolName(UnnamedTool)).toBe("unnamedMethod");
      expect(filterDisabledTools([UnnamedTool], ["unnamedMethod"])).toEqual([]);
    });

    it("returns undefined for a class without decorators", () => {
      class Plain {
        method() {}
      }
      expect(getToolName(Plain)).toBeUndefined();
    });
  });

  describe("matchesToolEntry", () => {
    it("matches an exact name", () => {
      expect(matchesToolEntry("sync", "sync")).toBe(true);
      expect(matchesToolEntry("syncAll", "sync")).toBe(false);
    });

    it("is case-sensitive", () => {
      expect(matchesToolEntry("sync", "Sync")).toBe(false);
      expect(matchesToolEntry("guiBrowse", "GUI*")).toBe(false);
      expect(matchesToolEntry("get_due_cards", "GET_DUE_CARDS")).toBe(false);
    });

    it("treats a trailing * as a prefix pattern", () => {
      expect(matchesToolEntry("guiBrowse", "gui*")).toBe(true);
      expect(matchesToolEntry("get_due_cards", "get_*")).toBe(true);
      expect(matchesToolEntry("listDecks", "gui*")).toBe(false);
    });

    it("treats a * elsewhere as a literal character", () => {
      expect(matchesToolEntry("guiBrowse", "g*Browse")).toBe(false);
      expect(matchesToolEntry("guiBrowse", "*Browse")).toBe(false);
      expect(matchesToolEntry("g*Browse", "g*Browse")).toBe(true);
    });
  });

  describe("isToolDisabled", () => {
    it("is true when any entry matches", () => {
      expect(isToolDisabled("deleteNotes", ["sync", "deleteNotes"])).toBe(true);
    });

    it("is false for an empty list", () => {
      expect(isToolDisabled("sync", [])).toBe(false);
    });
  });

  describe("filterDisabledTools", () => {
    it("returns every class for an empty list", () => {
      expect(filterDisabledTools(ESSENTIAL_MCP_TOOLS, [])).toEqual(
        ESSENTIAL_MCP_TOOLS,
      );
      expect(filterDisabledTools(GUI_MCP_TOOLS, [])).toEqual(GUI_MCP_TOOLS);
    });

    it("removes the matched tool classes and keeps the rest", () => {
      const result = filterDisabledTools(ESSENTIAL_MCP_TOOLS, [
        "sync",
        "deleteNotes",
      ]);

      expect(result).not.toContain(SyncTool);
      expect(result).not.toContain(DeleteNotesTool);
      expect(result).toContain(ListDecksTool);
      expect(result).toContain(GetDueCardsTool);
    });

    it("keeps classes without tool metadata whatever the entries", () => {
      const result = filterDisabledTools(ESSENTIAL_MCP_TOOLS, ["*"]);

      expect(result).toEqual([
        ReviewSessionPrompt,
        TwentyRulesPrompt,
        SystemInfoResource,
      ]);
    });

    it("leaves the input array unchanged", () => {
      const before = [...GUI_MCP_TOOLS];
      filterDisabledTools(GUI_MCP_TOOLS, ["gui*"]);
      expect(GUI_MCP_TOOLS).toEqual(before);
    });

    it("gui* selects exactly the GUI tools and no essential tool", () => {
      expect(filterDisabledTools(GUI_MCP_TOOLS, ["gui*"])).toEqual([]);
      expect(filterDisabledTools(ESSENTIAL_MCP_TOOLS, ["gui*"])).toEqual(
        ESSENTIAL_MCP_TOOLS,
      );
      expect(findDisabledToolNames(ALL_TOOLS, ["gui*"]).sort()).toEqual(
        [
          "guiAddCards",
          "guiBrowse",
          "guiCurrentCard",
          "guiDeckBrowser",
          "guiDeckOverview",
          "guiEditNote",
          "guiSelectCard",
          "guiSelectedNotes",
          "guiShowAnswer",
          "guiShowQuestion",
          "guiUndo",
        ].sort(),
      );
    });
  });

  describe("findDisabledToolNames", () => {
    it("lists the matched tool names", () => {
      expect(
        findDisabledToolNames(ALL_TOOLS, ["sync", "guiUndo", "missing"]),
      ).toEqual(["sync", "guiUndo"]);
    });

    it("is empty for an empty list", () => {
      expect(findDisabledToolNames(ALL_TOOLS, [])).toEqual([]);
    });
  });

  describe("findUnmatchedEntries", () => {
    it("reports entries that match no tool in either module", () => {
      expect(
        findUnmatchedEntries(ALL_TOOLS, [
          "gui*",
          "sync",
          "Sync",
          "g*Browse",
          "nope*",
        ]),
      ).toEqual(["Sync", "g*Browse", "nope*"]);
    });

    it("does not report gui* when the GUI tools are part of the union", () => {
      expect(findUnmatchedEntries(ESSENTIAL_MCP_TOOLS, ["gui*"])).toEqual([
        "gui*",
      ]);
      expect(findUnmatchedEntries(ALL_TOOLS, ["gui*"])).toEqual([]);
    });

    it("lists a repeated unmatched entry once", () => {
      expect(findUnmatchedEntries(ALL_TOOLS, ["nope", "nope"])).toEqual([
        "nope",
      ]);
    });

    it("is empty for an empty list", () => {
      expect(findUnmatchedEntries(ALL_TOOLS, [])).toEqual([]);
    });
  });
});
