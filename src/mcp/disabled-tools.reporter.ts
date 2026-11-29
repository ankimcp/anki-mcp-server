import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type Type,
} from "@nestjs/common";
import { APP_CONFIG, type AppConfig } from "@/config";
import {
  findDisabledToolNames,
  findUnmatchedEntries,
  getToolName,
} from "@/mcp/utils/tool-filter.utils";

/**
 * Injection token for every capability class the primitives modules are built
 * from, before `DISABLED_TOOLS` filtering.
 */
export const MCP_CAPABILITY_CLASSES = Symbol("MCP_CAPABILITY_CLASSES");

/**
 * Logs the outcome of `DISABLED_TOOLS` once per process, after the app has
 * initialized. By then the Nest `Logger` writes through the entry point's pino
 * instance (stderr for STDIO/tunnel, stdout for HTTP); logging while
 * `AppModule.forX()` builds the module graph would still hit Nest's default
 * console logger, which prints `log` and `warn` lines on stdout.
 */
@Injectable()
export class DisabledToolsReporter implements OnApplicationBootstrap {
  private readonly logger = new Logger(DisabledToolsReporter.name);

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(MCP_CAPABILITY_CLASSES)
    private readonly capabilityClasses: readonly Type[],
  ) {}

  onApplicationBootstrap(): void {
    const entries = this.config.disabledTools;
    if (entries.length === 0) return;

    const allTools = this.capabilityClasses;

    for (const entry of findUnmatchedEntries(allTools, entries)) {
      this.logger.warn(`DISABLED_TOOLS entry "${entry}" matches no tool.`);
    }

    const disabled = findDisabledToolNames(allTools, entries);
    const toolCount = allTools.filter(
      (controller) => getToolName(controller) !== undefined,
    ).length;
    if (toolCount > 0 && disabled.length === toolCount) {
      this.logger.warn(
        "DISABLED_TOOLS disables every tool: the server advertises no tools capability, so tools/list and tools/call fail with -32601 Method not found.",
      );
    }

    if (disabled.length > 0) {
      this.logger.log(`Disabled tools: ${disabled.join(", ")}`);
    }
  }
}
