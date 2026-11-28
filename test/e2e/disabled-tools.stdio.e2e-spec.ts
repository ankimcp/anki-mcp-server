/**
 * E2E tests for DISABLED_TOOLS - STDIO transport
 *
 * Verifies that matching tools are left out of tools/list and cannot be
 * called, while the remaining tools still work.
 *
 * Requires:
 *   - Docker container running: npm run e2e:up
 *   - Built project: npm run build
 */
import { callTool, listTools, setTransport, getTransport } from "./helpers";

describe("E2E: Disabled Tools (STDIO)", () => {
  beforeAll(() => {
    setTransport("stdio", {
      env: { DISABLED_TOOLS: "gui*,sync,deleteNotes" },
    });
    expect(getTransport()).toBe("stdio");
  });

  afterAll(() => {
    setTransport("stdio");
  });

  describe("Tool Discovery", () => {
    it("should leave the disabled tools out of the list", () => {
      const toolNames = listTools().map((t) => t.name);

      expect(toolNames).not.toContain("sync");
      expect(toolNames).not.toContain("deleteNotes");
      expect(toolNames.filter((name) => name.startsWith("gui"))).toEqual([]);
    });

    it("should still list the other tools", () => {
      const toolNames = listTools().map((t) => t.name);

      expect(toolNames).toContain("listDecks");
      expect(toolNames).toContain("addNote");
      expect(toolNames).toContain("get_due_cards");
    });
  });

  describe("Calls", () => {
    it("should fail a call to a disabled tool as an unknown tool", () => {
      // The Inspector checks the name against tools/list before sending the
      // call, so the failure is its own "not found on server" error.
      expect(() => callTool("sync")).toThrow(/not found on server/);
    });

    it("should still run an enabled tool", () => {
      const result = callTool("listDecks");
      expect(result).toHaveProperty("decks");
      expect(Array.isArray(result.decks)).toBe(true);
    });
  });
});
