import { Logger } from "@nestjs/common";
import type { AppConfig } from "@/config";
import { ESSENTIAL_MCP_TOOLS } from "@/mcp/primitives/essential";
import { GUI_MCP_TOOLS } from "@/mcp/primitives/gui";
import { getToolName } from "@/mcp/utils/tool-filter.utils";
import { DisabledToolsReporter } from "../disabled-tools.reporter";

const ALL_TOOLS = [...ESSENTIAL_MCP_TOOLS, ...GUI_MCP_TOOLS];

const ALL_DISABLED_WARNING =
  "DISABLED_TOOLS disables every tool: the server advertises no tools capability, so tools/list and tools/call fail with -32601 Method not found.";

function report(disabledTools: string[]) {
  const reporter = new DisabledToolsReporter(
    { disabledTools } as AppConfig,
    ALL_TOOLS,
  );
  reporter.onApplicationBootstrap();
}

describe("DisabledToolsReporter", () => {
  let warnSpy: jest.SpyInstance;
  let logSpy: jest.SpyInstance;

  beforeEach(() => {
    warnSpy = jest.spyOn(Logger.prototype, "warn").mockImplementation();
    logSpy = jest.spyOn(Logger.prototype, "log").mockImplementation();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("logs nothing when the list is empty", () => {
    report([]);

    expect(warnSpy).not.toHaveBeenCalled();
    expect(logSpy).not.toHaveBeenCalled();
  });

  it("lists the disabled tools across both modules in one line", () => {
    report(["sync", "guiUndo"]);

    expect(warnSpy).not.toHaveBeenCalled();
    expect(logSpy).toHaveBeenCalledTimes(1);
    expect(logSpy).toHaveBeenCalledWith("Disabled tools: sync, guiUndo");
  });

  it("warns once per entry that matches no tool", () => {
    report(["gui*", "nope", "nope", "Sync"]);

    expect(warnSpy).toHaveBeenCalledTimes(2);
    expect(warnSpy).toHaveBeenCalledWith(
      'DISABLED_TOOLS entry "nope" matches no tool.',
    );
    expect(warnSpy).toHaveBeenCalledWith(
      'DISABLED_TOOLS entry "Sync" matches no tool.',
    );
    expect(logSpy).toHaveBeenCalledTimes(1);
  });

  it("warns once when the entries disable every tool", () => {
    report(["*"]);

    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith(ALL_DISABLED_WARNING);
    expect(logSpy).toHaveBeenCalledTimes(1);
  });

  it("warns about every tool being disabled when the entries cover it together", () => {
    const names = ALL_TOOLS.map((tool) => getToolName(tool)).filter(
      (name): name is string => name !== undefined,
    );
    report(["gui*", ...names.filter((name) => !name.startsWith("gui"))]);

    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith(ALL_DISABLED_WARNING);
  });

  it("does not warn about every tool being disabled when one stays enabled", () => {
    report(["gui*"]);

    expect(warnSpy).not.toHaveBeenCalled();
  });

  it("warns without an info line when nothing matches", () => {
    report(["nope"]);

    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(logSpy).not.toHaveBeenCalled();
  });
});
