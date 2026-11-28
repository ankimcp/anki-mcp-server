import { configSchema, transformEnvToConfig } from "../config.schema";
import { getVersion } from "@/version";
import { ZodError } from "zod";

describe("Config Schema", () => {
  describe("transformEnvToConfig", () => {
    it("should transform flat env vars into nested config structure", () => {
      const env = {
        PORT: "8080",
        HOST: "0.0.0.0",
        NODE_ENV: "production",
        ANKI_CONNECT_URL: "http://anki.example.com:8765",
        ANKI_CONNECT_API_KEY: "test-key",
        ANKI_CONNECT_API_VERSION: "6",
        ANKI_CONNECT_TIMEOUT: "10000",
        TUNNEL_AUTH_CLIENT_ID: "test-client",
        TUNNEL_SERVER_URL: "wss://tunnel.example.com",
        LOG_LEVEL: "debug",
        MCP_SERVER_NAME: "custom-server",
        MCP_SERVER_VERSION: "9.9.9",
      };

      const config = transformEnvToConfig(env);

      expect(config).toEqual({
        port: "8080",
        host: "0.0.0.0",
        nodeEnv: "production",
        mcpServer: {
          name: "custom-server",
          version: "9.9.9",
        },
        allowedHosts: undefined,
        allowedOrigins: undefined,
        ankiConnect: {
          url: "http://anki.example.com:8765",
          apiKey: "test-key",
          apiVersion: "6",
          timeout: "10000",
        },
        auth: {
          clientId: "test-client",
        },
        tunnel: {
          serverUrl: "wss://tunnel.example.com",
        },
        logLevel: "debug",
      });
    });

    it("should handle undefined values", () => {
      const config = transformEnvToConfig({});

      expect(config).toEqual({
        port: undefined,
        host: undefined,
        nodeEnv: undefined,
        mcpServer: {
          name: undefined,
          version: undefined,
        },
        allowedHosts: undefined,
        allowedOrigins: undefined,
        ankiConnect: {
          url: undefined,
          apiKey: undefined,
          apiVersion: undefined,
          timeout: undefined,
        },
        auth: {
          clientId: undefined,
        },
        tunnel: {
          serverUrl: undefined,
        },
        logLevel: undefined,
      });
    });
  });

  describe("configSchema validation", () => {
    describe("defaults", () => {
      it("should apply all defaults when no values provided", () => {
        const config = configSchema.parse({
          ankiConnect: {},
          auth: {},
          tunnel: {},
        });

        expect(config).toEqual({
          port: 3000,
          host: "127.0.0.1",
          nodeEnv: "development",
          mcpServer: {
            name: "anki-mcp-server",
            version: getVersion(),
          },
          allowedHosts: [],
          allowedOrigins: [
            "http://localhost:*",
            "http://127.0.0.1:*",
            "https://localhost:*",
            "https://127.0.0.1:*",
          ],
          readOnly: false,
          disabledTools: [],
          ankiConnect: {
            url: "http://localhost:8765",
            apiVersion: 6,
            timeout: 5000,
          },
          auth: {
            clientId: "ankimcp-cli",
          },
          tunnel: {
            serverUrl: "wss://tunnel.ankimcp.ai",
          },
          logLevel: "info",
        });
      });
    });

    describe("server config", () => {
      it("should accept valid port", () => {
        const config = configSchema.parse({
          port: 8080,
          ankiConnect: {},
          auth: {},
          tunnel: {},
        });

        expect(config.port).toBe(8080);
      });

      it("should coerce string port to number", () => {
        const config = configSchema.parse({
          port: "8080",
          ankiConnect: {},
          auth: {},
          tunnel: {},
        });

        expect(config.port).toBe(8080);
      });

      it("should reject negative port", () => {
        expect(() =>
          configSchema.parse({
            port: -1,
            ankiConnect: {},
            auth: {},
            tunnel: {},
          }),
        ).toThrow(ZodError);
      });

      it("should accept valid host", () => {
        const config = configSchema.parse({
          host: "0.0.0.0",
          ankiConnect: {},
          auth: {},
          tunnel: {},
        });

        expect(config.host).toBe("0.0.0.0");
      });

      it("should accept valid nodeEnv values", () => {
        const envs: Array<"development" | "production" | "test"> = [
          "development",
          "production",
          "test",
        ];

        envs.forEach((env) => {
          const config = configSchema.parse({
            nodeEnv: env,
            ankiConnect: {},
            auth: {},
            tunnel: {},
          });

          expect(config.nodeEnv).toBe(env);
        });
      });

      it("should reject invalid nodeEnv", () => {
        expect(() =>
          configSchema.parse({
            nodeEnv: "invalid",
            ankiConnect: {},
            auth: {},
            tunnel: {},
          }),
        ).toThrow(ZodError);
      });
    });

    describe("readOnly config", () => {
      const base = { ankiConnect: {}, auth: {}, tunnel: {} };

      it("should default to false when not set", () => {
        const config = configSchema.parse(base);
        expect(config.readOnly).toBe(false);
      });

      it("should accept boolean true", () => {
        const config = configSchema.parse({ ...base, readOnly: true });
        expect(config.readOnly).toBe(true);
      });

      it("should accept boolean false", () => {
        const config = configSchema.parse({ ...base, readOnly: false });
        expect(config.readOnly).toBe(false);
      });

      it('should coerce string "true" to true', () => {
        const config = configSchema.parse({ ...base, readOnly: "true" });
        expect(config.readOnly).toBe(true);
      });

      it('should coerce string "false" to false (not truthy)', () => {
        const config = configSchema.parse({ ...base, readOnly: "false" });
        expect(config.readOnly).toBe(false);
      });

      it('should coerce "1" to true', () => {
        const config = configSchema.parse({ ...base, readOnly: "1" });
        expect(config.readOnly).toBe(true);
      });

      it('should coerce "0" to false', () => {
        const config = configSchema.parse({ ...base, readOnly: "0" });
        expect(config.readOnly).toBe(false);
      });

      it("should treat empty string as false", () => {
        const config = configSchema.parse({ ...base, readOnly: "" });
        expect(config.readOnly).toBe(false);
      });

      it("should treat undefined as false", () => {
        const config = configSchema.parse({ ...base, readOnly: undefined });
        expect(config.readOnly).toBe(false);
      });
    });

    describe("disabledTools config", () => {
      const base = { ankiConnect: {}, auth: {}, tunnel: {} };

      it("should default to an empty list when not set", () => {
        const config = configSchema.parse(base);
        expect(config.disabledTools).toEqual([]);
      });

      it("should treat an empty or blank string as an empty list", () => {
        expect(
          configSchema.parse({ ...base, disabledTools: "" }).disabledTools,
        ).toEqual([]);
        expect(
          configSchema.parse({ ...base, disabledTools: "  " }).disabledTools,
        ).toEqual([]);
      });

      it("should split CSV, trimming spaces and dropping empty items", () => {
        const config = configSchema.parse(
          transformEnvToConfig({
            DISABLED_TOOLS: " gui* , sync,,deleteNotes , ",
          }),
        );
        expect(config.disabledTools).toEqual(["gui*", "sync", "deleteNotes"]);
      });

      it("should keep entry case as given", () => {
        const config = configSchema.parse({
          ...base,
          disabledTools: "Sync,GUI*",
        });
        expect(config.disabledTools).toEqual(["Sync", "GUI*"]);
      });
    });

    describe("ankiConnect config", () => {
      it("should accept valid AnkiConnect config", () => {
        const config = configSchema.parse({
          ankiConnect: {
            url: "http://anki.example.com:8765",
            apiKey: "test-key",
            apiVersion: 6,
            timeout: 10000,
          },
          auth: {},
          tunnel: {},
        });

        expect(config.ankiConnect).toEqual({
          url: "http://anki.example.com:8765",
          apiKey: "test-key",
          apiVersion: 6,
          timeout: 10000,
        });
      });

      it("should coerce string values to numbers", () => {
        const config = configSchema.parse({
          ankiConnect: {
            apiVersion: "7",
            timeout: "15000",
          },
          auth: {},
          tunnel: {},
        });

        expect(config.ankiConnect.apiVersion).toBe(7);
        expect(config.ankiConnect.timeout).toBe(15000);
      });

      it("should reject invalid URL", () => {
        expect(() =>
          configSchema.parse({
            ankiConnect: {
              url: "not-a-url",
            },
            auth: {},
            tunnel: {},
          }),
        ).toThrow(ZodError);
      });

      it("should accept optional apiKey", () => {
        const config = configSchema.parse({
          ankiConnect: {},
          auth: {},
          tunnel: {},
        });

        expect(config.ankiConnect.apiKey).toBeUndefined();
      });

      it("should reject negative timeout", () => {
        expect(() =>
          configSchema.parse({
            ankiConnect: {
              timeout: -1000,
            },
            auth: {},
            tunnel: {},
          }),
        ).toThrow(ZodError);
      });
    });

    describe("auth config", () => {
      it("should accept valid auth config", () => {
        const config = configSchema.parse({
          auth: {
            clientId: "test-client",
          },
          ankiConnect: {},
          tunnel: {},
        });

        expect(config.auth).toEqual({
          clientId: "test-client",
        });
      });
    });

    describe("tunnel config", () => {
      it("should accept valid tunnel config", () => {
        const config = configSchema.parse({
          tunnel: {
            serverUrl: "wss://tunnel.example.com",
          },
          ankiConnect: {},
          auth: {},
        });

        expect(config.tunnel.serverUrl).toBe("wss://tunnel.example.com");
      });

      it("should reject invalid tunnel URL", () => {
        expect(() =>
          configSchema.parse({
            tunnel: {
              serverUrl: "not-a-url",
            },
            ankiConnect: {},
            auth: {},
          }),
        ).toThrow(ZodError);
      });
    });

    describe("logging config", () => {
      it("should accept valid log levels", () => {
        const levels: Array<"debug" | "info" | "warn" | "error"> = [
          "debug",
          "info",
          "warn",
          "error",
        ];

        levels.forEach((level) => {
          const config = configSchema.parse({
            logLevel: level,
            ankiConnect: {},
            auth: {},
            tunnel: {},
          });

          expect(config.logLevel).toBe(level);
        });
      });

      it("should reject invalid log level", () => {
        expect(() =>
          configSchema.parse({
            logLevel: "invalid",
            ankiConnect: {},
            auth: {},
            tunnel: {},
          }),
        ).toThrow(ZodError);
      });
    });

    describe("full integration", () => {
      it("should validate complete config from transformed env", () => {
        const env = {
          PORT: "3000",
          HOST: "127.0.0.1",
          NODE_ENV: "production",
          ANKI_CONNECT_URL: "http://localhost:8765",
          ANKI_CONNECT_API_KEY: "secret-key",
          ANKI_CONNECT_API_VERSION: "6",
          ANKI_CONNECT_TIMEOUT: "5000",
          TUNNEL_AUTH_CLIENT_ID: "ankimcp-cli",
          TUNNEL_SERVER_URL: "wss://tunnel.ankimcp.ai",
          LOG_LEVEL: "info",
        };

        const transformed = transformEnvToConfig(env);
        const config = configSchema.parse(transformed);

        expect(config).toMatchObject({
          port: 3000,
          host: "127.0.0.1",
          nodeEnv: "production",
          ankiConnect: {
            url: "http://localhost:8765",
            apiKey: "secret-key",
            apiVersion: 6,
            timeout: 5000,
          },
          auth: {
            clientId: "ankimcp-cli",
          },
          tunnel: {
            serverUrl: "wss://tunnel.ankimcp.ai",
          },
          logLevel: "info",
        });
      });

      it("should validate partial config with defaults", () => {
        const env = {
          PORT: "8080",
          NODE_ENV: "test",
        };

        const transformed = transformEnvToConfig(env);
        const config = configSchema.parse(transformed);

        expect(config.port).toBe(8080);
        expect(config.nodeEnv).toBe("test");
        expect(config.host).toBe("127.0.0.1"); // default
        expect(config.ankiConnect.url).toBe("http://localhost:8765"); // default
        expect(config.logLevel).toBe("info"); // default
      });
    });
  });
});
