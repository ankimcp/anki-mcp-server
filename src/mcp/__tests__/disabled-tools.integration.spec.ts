import { Test, TestingModule } from "@nestjs/testing";
import { INestApplication } from "@nestjs/common";
import type { CustomStrategy } from "@nestjs/microservices";
import request from "supertest";
import { AppModule } from "@/app.module";
import { createMcpHttpServer } from "@/http/mcp-http.factory";
import { buildConfigInput, loadValidatedConfig } from "@/config";

/**
 * Boots `AppModule.forHttp()` in-process the way main-http.ts does (see
 * dns-rebinding.integration.spec.ts) with `sync` disabled, so a `tools/call`
 * reaches mcp-nest's own tool lookup rather than a client-side check.
 */
async function bootHttpApp(disabledTools: string): Promise<INestApplication> {
  const mcpHttp = createMcpHttpServer(loadValidatedConfig().mcpServer);
  const moduleFixture: TestingModule = await Test.createTestingModule({
    imports: [
      AppModule.forHttp(mcpHttp, {
        ...buildConfigInput(),
        DISABLED_TOOLS: disabledTools,
      }),
    ],
  }).compile();

  const app = moduleFixture.createNestApplication();
  mcpHttp.strategy.setHttpAdapter(app.getHttpAdapter());
  app.connectMicroservice<CustomStrategy>({ strategy: mcpHttp.strategy });
  await app.init();
  await app.startAllMicroservices();
  return app;
}

function postMcp(app: INestApplication, body: object) {
  return request(app.getHttpServer())
    .post("/")
    .set("Content-Type", "application/json")
    .set("Accept", "application/json, text/event-stream")
    .send({ jsonrpc: "2.0", ...body });
}

describe("DISABLED_TOOLS (HTTP module integration)", () => {
  let app: INestApplication;

  beforeEach(async () => {
    app = await bootHttpApp("sync");
  });

  afterEach(async () => {
    if (app) {
      await app.close();
    }
  });

  it("answers a call to a disabled tool with -32602 Unknown tool", async () => {
    const res = await postMcp(app, {
      id: 1,
      method: "tools/call",
      params: { name: "sync", arguments: {} },
    });

    expect(res.body.error?.code).toBe(-32602);
    expect(res.body.error?.message).toContain("Unknown tool: sync");
  });

  it("still lists the tools that are not disabled", async () => {
    const res = await postMcp(app, { id: 2, method: "tools/list" });

    const names = (res.body.result?.tools ?? []).map(
      (tool: { name: string }) => tool.name,
    );
    expect(names).toContain("listDecks");
    expect(names).not.toContain("sync");
  });
});
