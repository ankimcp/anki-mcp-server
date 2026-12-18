# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

MCP server enabling AI assistants to interact with Anki via AnkiConnect. Built with NestJS and `@rekog/mcp-nest`.

- **Package**: `@ankimcp/anki-mcp-server` (npm)
- **License**: MIT
- **Status**: Beta (0.x.x) - breaking changes allowed
- **User-facing docs**: `README.md` covers installation, client setup (Claude Desktop/MCPB, HTTP, tunnel), and the full tool catalog — consult it for anything user-facing rather than reconstructing it here.

## Quick Reference

```bash
# Build & Run
npm run build                    # Build → dist/ (all three entry points)
npm run start:dev:stdio          # STDIO mode with watch
npm run start:dev:http           # HTTP mode with watch

npm run start:dev:tunnel         # Tunnel mode with watch + debug

# Testing
npm test                         # All tests
npm test -- path/to/file.spec.ts # Single test file
npm run test:tools               # Tool unit tests only
npm run test:workflows           # Multi-tool workflow scenarios (mocked)
npm run test:cov                 # With coverage (70% threshold)
npm run e2e:full:local           # One-shot E2E: up → test → down
npm run smoke:pack               # Pack + install from tarball (no lockfile), verify initialize/tools-list

# Quality
npm run lint && npm run type-check   # Pre-push checks (also runs via Husky)

# Debugging
npm run inspector:stdio          # MCP Inspector UI for testing tools
npm run inspector:stdio:debug    # With debugger on port 9229
npm run inspector:http           # Inspector against HTTP transport
```

## Architecture

### Entry Points

Three entry points compiled in a single build:

| Mode | Entry | Use Case | Logging |
|------|-------|----------|---------|
| STDIO | `dist/main-stdio.js` | Claude Desktop, MCP clients | stderr |
| HTTP | `dist/main-http.js` | Web-based AI (ChatGPT, claude.ai) | stdout |
| Tunnel | `dist/main-tunnel.js` | Remote access via WebSocket tunnel | stderr |

### Core Files

```
src/
├── main-stdio.ts            # STDIO bootstrap: NestFactory.createMicroservice() with the MCP strategy
├── main-http.ts             # HTTP bootstrap: NestFactory.create() + guards + connectMicroservice()
├── main-tunnel.ts           # Tunnel bootstrap: auth commands + WebSocket tunnel
├── app.module.ts            # Root module with forStdio()/forHttp()/forTunnel() factories
├── bootstrap.ts             # Shared logger setup (pino → NestJS LoggerService) + createMcpStrategy()
├── version.ts               # Package version constant (read from package.json at build)
├── cli/                     # CLI layer (Commander parsing + user-facing output)
│   ├── args.ts              # Commander entrypoint: option parsing, subcommand dispatch
│   ├── cli-output.ts        # User-facing print helpers (cli.success/error/info/box) — separate from args.ts so non-CLI code can use it without pulling in Commander
│   ├── spinner.ts           # Terminal spinner for long-running CLI operations
│   └── index.ts             # Barrel re-export for the cli module
├── app-config.service.ts    # IAnkiConfig implementation (reads from validated AppConfig)
├── config/                  # Zod-validated config system (schema, factory, APP_CONFIG token)
├── services/ngrok.service.ts # Optional ngrok subprocess for HTTP-mode public tunneling
├── http/guards/             # HTTP-only guards: origin-validation + host-validation (DNS-rebinding protection)
├── http/mcp-http.factory.ts # StreamableHttpTransport + the Nest controller that owns the MCP route
├── tunnel/                  # Tunnel mode: WebSocket client, OAuth device flow, credentials
│   ├── tunnel.client.ts     # WebSocket client for tunnel server
│   ├── tunnel.transport.ts  # McpTransport for tunnel mode: owns the bound MCP server + handleRequest()
│   ├── in-memory.transport.ts # SDK Transport that pairs a relayed request with the server's response
│   ├── tunnel.protocol.ts   # WS message type definitions (request/response/ping/error)
│   ├── device-flow.service.ts # OAuth device flow authentication
│   ├── credentials.service.ts # Persistent credential storage
│   └── commands/            # CLI command handlers (login, logout, tunnel)
└── mcp/
    ├── clients/anki-connect.client.ts  # HTTP client using ky (retries, error handling, read-only guard)
    ├── config/anki-config.interface.ts # ANKI_CONFIG injection token + IAnkiConfig interface
    ├── types/anki.types.ts             # Shared Anki types (cards, notes, ratings)
    ├── disabled-tools.reporter.ts      # Startup log/warnings for DISABLED_TOOLS
    ├── utils/                          # Shared utilities (anki.utils, date.utils, markdown.utils, stats.utils, media-validation.utils, card-states.utils, deck-hierarchy.utils, card-validation.utils, card-suspension.utils, tool-filter.utils)
    ├── primitives/essential/           # Core tools, prompts, resources
    └── primitives/gui/                 # GUI-specific tools (require user approval)
```

### Module System

```
AppModule.forStdio()/forHttp()/forTunnel()
  → MCP_STRATEGY provider           # the McpStrategy the entry point built
  → McpPrimitivesAnkiEssentialModule.forRoot()
  → McpPrimitivesAnkiGuiModule.forRoot()
```

Each entry point builds exactly one `McpStrategy` (`new McpStrategy({ name, version, icons, instructions, transports })` — see `createMcpStrategy()` in `bootstrap.ts`) and hands the same instance to both `AppModule.forX()` (as `MCP_STRATEGY`) and the NestJS microservice connection: `createMicroservice()` for STDIO/tunnel, `connectMicroservice()` + `startAllMicroservices()` for HTTP. Transports are instances, not enum values — `new StdioTransport()`, `new StreamableHttpTransport()`, `new TunnelTransport()`.

All tools/prompts/resources are `@McpController()` classes listed in each primitive module's `controllers` array (see `ESSENTIAL_MCP_TOOLS` and `GUI_MCP_TOOLS`). NestJS scans every module's controllers for the `@MessagePattern` handlers that `@Tool`/`@Prompt`/`@Resource` compile to, so `AppModule` does not re-list them.

**HTTP mode** does not let the transport self-mount its route. `createMcpHttpServer()` (`src/http/mcp-http.factory.ts`) builds the MCP endpoint as a controller via the `McpHttpControllerFor(transport)` mixin, so requests run through the Nest pipeline and the Origin/Host `APP_GUARD`s apply. A self-mounted route would register straight on the HTTP adapter and bypass them.

**Tunnel mode** uses `TunnelTransport` (`src/tunnel/tunnel.transport.ts`): it gets a fully-wired server from `ctx.createBoundServer(session)`, connects it to an `InMemoryTransport` channel, and exposes `handleRequest(body)`. `TunnelClient` relays request bodies from the tunnel server over WebSocket into that method. Bootstrap lives in `src/tunnel/commands/tunnel.command.ts`. The bound server is created with `era: "legacy"`, so tunnel mode serves only the 2025 protocol revision — STDIO and HTTP also negotiate the 2026-07-28 revision.

### Key Patterns

**Tool response format**: Success paths return raw objects matching the tool's `outputSchema`. The mcp-nest handler validates and wraps them automatically. Error paths use `createErrorResponse(error, context)` from `anki.utils.ts` which returns `CallToolResult` with `isError: true` and bypasses outputSchema validation. Two distinct `success: false` shapes exist: with `error` + `isError: true` (from `createErrorResponse`) the call failed; without them (see `add-notes.tool.ts`, `suspend`/`unsuspend`) the call ran and the payload describes a partial outcome — routing those through `createErrorResponse` would drop `structuredContent`.

**Action helper pattern**: The former aggregate tools (`deckActions`, `tagActions`, `mediaActions`) were split into single-purpose tools (`list-decks.tool.ts`, `deck-stats.tool.ts`, `create-deck.tool.ts`, `change-deck.tool.ts`, `store-media-file.tool.ts`, `replace-tags.tool.ts`, …). Their directories now hold only `actions/*.action.ts` — pure functions taking `(params, ankiClient)` that the split tools import. The tool class stays thin: log, call the helper, wrap failures in `createErrorResponse`.

**Read-only mode**: `AnkiConnectClient` enforces read-only mode by checking actions against a `WRITE_ACTIONS` set before sending requests. Throws `ReadOnlyModeError`. The set covers content, deck, tag, media and note-type writes, the manual rescheduling actions (`forgetCards`, `setDueDate`), `guiUndo`, and the Add/Edit dialogs (`guiAddCards`, `guiEditNote`). Still allowed: `answerCards` (rating during review), `suspend`/`unsuspend`, `sync`, and the GUI navigation actions. `createErrorResponse` replaces the caller's hint with a read-only hint for a `ReadOnlyModeError`, so tools need no special handling.

**Disabled tools**: `DISABLED_TOOLS` is applied in `McpPrimitivesAnkiEssentialModule.forRoot()` and `McpPrimitivesAnkiGuiModule.forRoot()`, which drop matching tool classes from their `controllers` before Nest scans them, so a disabled tool is never registered (absent from `tools/list`; a call gets `-32602 Unknown tool`). When the entries disable every tool, mcp-nest still advertises the `tools` capability and binds its handlers (it does so regardless of the item count since 2.0.10), so `tools/list` returns `[]` and every `tools/call` gets `-32602 Unknown tool`. The matching rules live in `src/mcp/utils/tool-filter.utils.ts`; classes without `@Tool` metadata (prompts, resources) are always kept, and the exported `ESSENTIAL_MCP_TOOLS`/`GUI_MCP_TOOLS` stay complete. `DisabledToolsReporter` (`src/mcp/disabled-tools.reporter.ts`) logs the disabled tools and warns about entries that match nothing and about every tool being disabled, on `onApplicationBootstrap` so the output goes through the entry point's pino logger. It checks the entries against `ALL_MCP_CAPABILITY_CLASSES` in `app.module.ts` (injected as `MCP_CAPABILITY_CLASSES`), the unfiltered union of the primitives modules' arrays, so a new primitives module adds its array there.

**Config system**: Two injection tokens:
- `APP_CONFIG` — validated `AppConfig` object (Zod schema in `src/config/config.schema.ts`). Provided as `useValue` after parsing env + CLI overrides.
- `ANKI_CONFIG` — AnkiConnect-specific config interface. Provided via `useClass: AppConfigService` in each module's `forRoot()`. Modules can swap the config provider for testing.

**Environment Configuration**: Config `process.env.*` reads go through `buildConfigInput()` in `src/config/config.factory.ts`. CLI args override env vars in memory (no `process.env` mutation). Services inject `AppConfigService` for type-safe access. Two deliberate exceptions sit outside the config system: `media-validation.utils.ts` (`MEDIA_*`) and `system-info.resource.ts` read `process.env` directly.

### Upstream AnkiConnect Quirks

These are upstream behaviors that shape tool design — surface them in tool descriptions, stated as facts about the tool (see "Description style" below), so the AI can avoid them:

- **`updateNoteFields` silently fails** if the target note is open in Anki's Browse window. The request returns 200 but fields don't persist. The tool description states this.
- **Model CSS is per-note-type, not per-note.** Use `modelStyling` to fetch CSS for a model; `notesInfo` tells you which model each note uses. `updateNoteFields` should preserve inline styles.
- **`sync` relies on the desktop app being logged into AnkiWeb.** There's no API path to authenticate — surface a helpful error hint.
- **`deleteNotes` permanently removes the notes and cascades to all their cards.** Anki's undo history (Edit > Undo, or `guiUndo`, which reverts the newest step) can restore them until that history is cleared, for example by a change Anki does not record for undo such as `updateNoteFields`; after that only a backup restores them. The tool requires explicit `confirmDeletion: true`.

### Build & Tooling Notes

- **NestJS CLI** builds the project (`nest build`). Asset copying is configured in `nest-cli.json` — all `**/*.md` files in `src/` are copied to `dist/`. This matters for prompt templates that reference markdown files.
- **`prebuild` hook** runs `scripts/generate-icon.mjs` before every `npm run build` (via npm's `pre*` lifecycle) — that's why an icon-generation step fires on build. It's expected, not a stray command.
- **ESLint flat config** (`eslint.config.mjs`) — not legacy `.eslintrc`. Uses `typescript-eslint` + Prettier integration.
- **TypeScript**: `strict: true`, target ES2023, `nodenext` module resolution. Path aliases are resolved by both `tsconfig.json` and Jest's `moduleNameMapper`.
- **Zod 4** (`^4.6.7`) — not Zod 3. Some patterns like `z.preprocess` in `config.schema.ts` are Zod 3 holdovers that still work but may need migration.

### Path Aliases

- `@/*` → `src/*`
- `@test/*` → `test/*`

### Key Dependencies

- **Zod v4** (`zod@^4.x`) — NOT v3. Zod 4 has different APIs (e.g., `z.interface()`, changed error handling). Don't use v3 patterns.
- **`@rekog/mcp-nest` v2** (pinned exactly, `2.3.0`) — NOT v1. Pinned, not a caret range: its SDK peer range moves between minors (2.2.0 raised it to `^2.4.0`), and a floating mcp-nest next to pinned SDK packages broke lockfile-less installs. Bump it together with the SDK. No `McpModule.forRoot()`: the server is a NestJS microservice `CustomTransportStrategy` (`McpStrategy`), capability classes are `@McpController()`s, and handler methods take `@Payload()`.
- **`@modelcontextprotocol/{core,node,server}` v2** (pinned exactly: core/server `2.6.0`, node `2.1.3`) — the MCP SDK. `server` depends on the identical `core` version, and `node` 2.1.3 needs `server` `^2.6.0`. The old single `@modelcontextprotocol/sdk` package is gone. Don't bump without testing MCP protocol compatibility.
- **`@nestjs/microservices`** — required by mcp-nest v2 (`CustomStrategy`, `@Payload()`), not optional.
- **TypeScript** — `strict: true`, `module: "nodenext"`, target `ES2023`. Path aliases (`@/`, `@test/`) handle most imports.
- **ESLint** — Flat config (`eslint.config.mjs`), not legacy `.eslintrc`.


### Logging Guidelines

**Two types of output - don't mix them:**

1. **CLI Output** (user-facing, clean, no timestamps):
   ```typescript
   import { cli } from '@/cli/cli-output';

   cli.success('Connected to Anki');      // ✓ Connected to Anki
   cli.error('Connection failed');         // ✗ Connection failed
   cli.info('Starting server...');         // Starting server...
   cli.box('Tunnel URL', 'https://...');   // Boxed message
   cli.blank();                            // Empty line
   ```

2. **Logger** (internal logging, with timestamps and levels):
   ```typescript
   import { Logger } from '@nestjs/common';

   private readonly logger = new Logger(MyService.name);

   this.logger.log('Info message');
   this.logger.warn('Warning message');
   this.logger.error('Error message');
   this.logger.debug('Debug message');
   ```

**When to use which:**
- `cli.*` → User-facing output in CLI commands (tunnel, login, logout, startup banners)
- `Logger` → Internal service logging, debugging, warnings

**Never use raw `console.log/error/warn`** - use `cli.*` or `Logger` instead.

## Adding New Tools

### Essential Tools (general Anki operations)

1. Create `src/mcp/primitives/essential/tools/your-tool.tool.ts`
2. Export from `src/mcp/primitives/essential/index.ts`
3. Add to `ESSENTIAL_MCP_TOOLS` array
4. **Update `manifest.json`** tools array
5. Create test: `src/mcp/primitives/essential/tools/__tests__/your-tool.tool.spec.ts`
6. **Add a `CHANGELOG.md` entry** under the top `[Unreleased]` section

**Note**: `ESSENTIAL_MCP_TOOLS` is the module's `controllers` array — tools, prompts, and resources that MCP-Nest discovers. Infrastructure (`AnkiConnectClient`, the config providers) is listed inline in the module's `providers`.

If the AnkiConnect logic is bulky or shared with another tool, put it in a pure `actions/*.action.ts` helper and keep the tool class thin — see `list-decks.tool.ts` → `deckActions/actions/listDecks.action.ts`.

For tools with complex output schemas, extract Zod types into a `*.types.ts` file alongside the tool (see `collection-stats/collection-stats.types.ts` and `review-stats/review-stats.types.ts`).

### GUI Tools (interface operations)

Same as above but in `src/mcp/primitives/gui/`. The description says, as facts, that the tool acts on the Anki desktop window on the user's screen and what it changes there, that it is for when the user asks for it, and (where relevant) that it is not part of a review session — e.g. "Opens the Card Browser window in the Anki desktop app on the user's screen… For when the user asks to open the browser… Not part of a review session." Any tool that opens a window or changes the displayed screen or current deck gets `readOnlyHint: false`; only tools that change neither Anki data nor the screen (`guiSelectedNotes`, `guiCurrentCard`) are read-only.

### Description style

Tool descriptions, parameter `.describe()` text and the server instructions (`MCP_SERVER_INSTRUCTIONS` in `src/mcp/mcp-instructions.ts`) state **facts** about the tool — what it does, when it is useful, its consequences — not **orders** to the model. No `IMPORTANT:`/`CRITICAL:`/`ALWAYS`/`NEVER`/`DO NOT`/"Use X FIRST"/"Wait for user". When an order carried a real signal, keep the signal as a fact ("Permanently deletes the notes and all their cards", "Records a real review in Anki's scheduler"). Cross-tool choreography (sync offer, review loop, GUI-on-request) lives in the server instructions. Cross-references to this server's own tools are fine. The `hint`, `message`, `warning` and error strings built in the tool and action files under `src/mcp/primitives` follow the same rule: "modelNames lists the available models", not "Use modelNames to see available models"; "This can happen when Anki is not running", not "Make sure Anki is running" (a catch-all branch names possible causes, not a definite one). Error messages thrown by `AnkiConnectClient` and the media-validation error classes are not covered. `src/mcp/primitives/__tests__/tool-metadata-policy.spec.ts` enforces the marker list and the annotation set for every registered tool.

### Tool Pattern

```typescript
// 1. Zod schema for input validation
// 2. @McpController() class with AnkiConnectClient injected (registered as a module controller)
// 3. @Tool({ name, description, parameters, outputSchema, annotations }) decorator
// 4. Handler method taking @Payload() params, calling AnkiConnectClient.invoke()
// 5. Success: return raw object matching outputSchema (handler wraps it automatically)
// 6. Error: return createErrorResponse() (bypasses outputSchema validation)
```

**outputSchema**: All tools define a Zod `outputSchema` in the `@Tool` decorator. The mcp-nest handler validates success returns via `safeParse()` and wraps them as `structuredContent`. Error returns via `createErrorResponse()` have a `content` array and bypass schema validation.

**annotations**: All tools declare `title`, `readOnlyHint`, `destructiveHint`, `openWorldHint`, and optionally `idempotentHint` in the `@Tool` decorator. `openWorldHint` is `true` only for tools that reach beyond the local collection (`sync`, `storeMediaFile`, `updateNoteFields` media URLs). `destructiveHint` is `true` when the call loses data that another call to this server cannot restore (field overwrite, full CSS/template replace, scheduling overwrite, media overwrite, deletes, undo); reversible changes (tag edits, deck moves, suspend, field rename/reposition) stay `false`.

See `src/mcp/primitives/essential/tools/sync.tool.ts` for minimal example.

## Testing

### Test Organization

Three distinct tiers — pick the right one for the change:

- **Unit** — `src/**/__tests__/*.spec.ts`, colocated with source. Mock `AnkiConnectClient`. Fast, run on every push.
  - Tool-level tests live next to each tool (e.g. `src/mcp/primitives/essential/tools/__tests__/`).
  - App-level wiring tests live in `src/__tests__/` (`app-config.service.spec.ts`, `cli.spec.ts`, `main-http.spec.ts`) — bootstrap, CLI parsing, config validation.
- **Workflows** — `test/workflows/*.spec.ts` (e.g., `note-management.spec.ts`, `review-session.spec.ts`). Multi-tool scenarios still against a mocked client. Use for cross-tool invariants.
- **E2E** — `test/e2e/*.e2e-spec.ts`. Hits a real Anki + AnkiConnect running in Docker. Covers both STDIO and HTTP transports.

Shared test infra:

- `src/test-fixtures/test-helpers.ts` — `parseToolResult()`
- `src/test-fixtures/mock-data.ts` — `mockNotes`, `mockDecks`, `mockCards`, `mockErrors`
- `test/jest-environments/timezone.environment.ts` — Jest environment that pins the process timezone for one spec file via a `@jest-environment` docblock (writing `process.env.TZ` inside a test has no effect — Jest sandboxes `process.env`). Use it for anything that depends on local-day boundaries.

```bash
# Single test file
npm test -- src/mcp/primitives/essential/tools/__tests__/sync.tool.spec.ts
```

**ESM deps load natively**: Jest runs with `--experimental-vm-modules` (wired into the npm test scripts via `NODE_OPTIONS` — see the Environment section), so ESM-only deps like `ky`, `unified`, and `remark-parse` load without transformation. The `transformIgnorePatterns` jest-config workaround was removed; new ESM deps need no special handling.

### E2E Tests (requires Docker)

```bash
npm run e2e:up              # Start Anki + AnkiConnect containers
npm run e2e:test            # Run all E2E tests
npm run e2e:test:stdio      # STDIO transport only
npm run e2e:test:http       # HTTP transport only
npm run e2e:down            # Stop containers
npm run e2e:full:local      # All-in-one: up → test → down
```

## Git Hooks (Husky)

- **pre-commit**: Runs `npm run sync-version` to sync `package.json` version → `manifest.json`, then stages `manifest.json`
- **pre-push**: Runs lint, type-check, and full test suite (all must pass)

## Release Process

1. Update version in `package.json` (single source of truth — pre-commit hook syncs to `manifest.json`)
2. Rename the `## [Unreleased]` section in `CHANGELOG.md` to the new version and date
3. **Add new tools to `manifest.json` tools array**
4. Commit and tag: `git tag -a v0.x.0 -m "message" && git push origin v0.x.0`
5. GitHub Actions handles: version sync, build, MCPB bundle, npm publish, GitHub release

**npm publishing** uses OIDC Trusted Publishing (no `NPM_TOKEN` needed). The `--provenance` flag triggers OIDC auth and generates cryptographic attestations. Configured in `npm-publish.yml` and `npm-publish-legacy.yml`.

**MCP Registry publishing** is handled by `mcp-registry-publish.yml`, which publishes `server.json` to the official MCP registry on tagged releases (wired in v0.18.4).

**Don't run `npm run mcpb:bundle` manually** - CI handles it.

## MCPB Bundle Notes

Bundle uses STDIO entry point. Key gotchas:

- User config keys in `manifest.json` must be **snake_case** (e.g., `anki_connect_url`)
- Peer dependencies of `@rekog/mcp-nest` must stay as direct deps (`@modelcontextprotocol/{core,node,server}`, `@nestjs/microservices`)
- `mcpb clean` removes devDeps to optimize size (47MB → ~10MB)
- Use **npm** (not pnpm) - `mcpb clean` doesn't work with pnpm's node_modules

## Environment

Node.js requirement: `>=22.12.0` (Node 20 reached end-of-life on 2026-04-30; oldest supported LTS is Node 22). That is the runtime floor — the highest `engines.node` among production deps is `commander`'s `>=22.12.0`.

**Development needs a newer Node than `engines` declares**: `@modelcontextprotocol/inspector` (devDependency, drives the E2E suite) requires `>=22.19.0`. NestJS 12 ships ESM-only packages (`@nestjs/{common,core,microservices,platform-express}`); Node's `require(esm)` interop lets the app itself run fine on Node `>=22.12`, but Jest's own module loader gates `require(esm)` on `vm.SourceTextModule` being available — that needs both Node `>=24.9` and the `--experimental-vm-modules` V8 flag, not the Node version alone. The npm test scripts (`test`, `test:tools`, `test:workflows`, `test:cov`, etc.) already set `NODE_OPTIONS=--experimental-vm-modules`, so contributors running `npm test` don't need to set anything manually. Without that combination, unit tests that import Nest fail with `ERR_REQUIRE_ESM`-style "Must use import to load ES Module" errors. So development/testing now needs Node `>=24.9` as the floor, even though `engines.node` deliberately stays at the runtime floor so consumers aren't forced higher for tooling they never install. On an older Node, `npm install` warns `EBADENGINE` and both E2E and unit tests can fail.

Key environment variables (all have defaults, see `src/config/config.schema.ts`):
- `ANKI_CONNECT_URL` — AnkiConnect URL (default: `http://localhost:8765`)
- `ANKI_CONNECT_API_KEY` — Optional AnkiConnect API key
- `TUNNEL_SERVER_URL` — Tunnel server WebSocket URL (default: `wss://tunnel.ankimcp.ai`)
- `TUNNEL_AUTH_CLIENT_ID` — OAuth/OIDC client ID for tunnel auth
- `LOG_LEVEL` — `debug|info|warn|error` (default: `info`)
- `READ_ONLY` — `true|1` to block write operations (enforced in `AnkiConnectClient`)
- `DISABLED_TOOLS` — comma-separated tool names or `prefix*` patterns (e.g. `gui*,sync`) left out of registration; default empty

### Media Security

The media tools (`storeMediaFile`, `retrieveMediaFile`, `deleteMediaFile`) and `updateNoteFields` audio/picture/video fields validate inputs against prompt-injection and SSRF attacks:

- **File paths** — MIME-type allowlist (media only). Non-media files (SSH keys, creds, shell configs) are rejected. Paths are resolved on the MCP server's host with symlinks followed; the type and import-dir checks apply to the target.
  - `MEDIA_ALLOWED_TYPES` — extra MIME types (comma-separated)
  - `MEDIA_IMPORT_DIR` — restrict imports to a specific directory
- **URLs** — SSRF guard blocks loopback (127.x), RFC1918 (10/8, 172.16/12, 192.168/16), link-local (169.254.x), and non-HTTP(S) schemes.
  - `MEDIA_ALLOWED_HOSTS` — allowlist specific private hosts (e.g., `192.168.1.50,my-nas`)
- **Filenames** — must be plain names; names with path separators, drive prefixes, null bytes, or that are `.`/`..`/empty are rejected (not rewritten).

Validation lives in `src/mcp/utils/media-validation.utils.ts`; callers are `mediaActions/actions/{store,retrieve,delete}MediaFile.action.ts` and `update-note-fields.tool.ts`. Unit coverage in `src/mcp/utils/__tests__/media-validation.utils.spec.ts`, E2E in `test/e2e/media-security.stdio.e2e-spec.ts`. When touching these, always add a test — the recent path-traversal fix (commit f94cfb8) was reported externally.
