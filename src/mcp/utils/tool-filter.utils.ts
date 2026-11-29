/**
 * Matching rules for `DISABLED_TOOLS`. Each entry is an exact, case-sensitive
 * tool name, or a prefix pattern when it ends in `*` (`gui*`). A `*` anywhere
 * else is part of a literal name and matches nothing.
 *
 * Filtering works on the capability classes a primitives module registers as
 * controllers: a class whose tool name matches is left out before Nest scans
 * the module, so the tool is never registered. Prompt and resource classes
 * carry no tool metadata and are always kept.
 */
import type { Type } from "@nestjs/common";
import { MCP_TOOL_METADATA_KEY, type ToolOptions } from "@rekog/mcp-nest";

/**
 * Returns the tool name of the class's `@Tool` method, or `undefined` for a
 * class without one (prompts, resources). Like mcp-nest, falls back to the
 * method name when `@Tool` has no `name`.
 */
export function getToolName(controller: Type): string | undefined {
  const proto = controller.prototype as object;
  for (const key of Object.getOwnPropertyNames(proto)) {
    if (key === "constructor") continue;
    const method = Object.getOwnPropertyDescriptor(proto, key)?.value;
    if (typeof method !== "function") continue;
    const options = Reflect.getMetadata(MCP_TOOL_METADATA_KEY, method) as
      ToolOptions | undefined;
    if (options) return options.name || key;
  }
  return undefined;
}

export function matchesToolEntry(name: string, entry: string): boolean {
  return entry.endsWith("*")
    ? name.startsWith(entry.slice(0, -1))
    : name === entry;
}

export function isToolDisabled(
  name: string,
  entries: readonly string[],
): boolean {
  return entries.some((entry) => matchesToolEntry(name, entry));
}

/** Returns a new array without the tool classes the entries match. */
export function filterDisabledTools<T extends Type>(
  controllers: readonly T[],
  entries: readonly string[],
): T[] {
  return controllers.filter((controller) => {
    const name = getToolName(controller);
    return name === undefined || !isToolDisabled(name, entries);
  });
}

/** Names of the tools among `controllers` that the entries match. */
export function findDisabledToolNames(
  controllers: readonly Type[],
  entries: readonly string[],
): string[] {
  return controllers
    .map(getToolName)
    .filter(
      (name): name is string =>
        name !== undefined && isToolDisabled(name, entries),
    );
}

/**
 * Entries that match no tool among `controllers`, each listed once. Pass every
 * module's classes together: `gui*` matches nothing among the essential tools
 * alone.
 */
export function findUnmatchedEntries(
  controllers: readonly Type[],
  entries: readonly string[],
): string[] {
  const names = controllers
    .map(getToolName)
    .filter((name): name is string => name !== undefined);
  return [...new Set(entries)].filter(
    (entry) => !names.some((name) => matchesToolEntry(name, entry)),
  );
}
