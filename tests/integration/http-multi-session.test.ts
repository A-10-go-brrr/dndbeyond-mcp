import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { startHttpServer } from "../../src/http.js";

// Regression test for a real production bug: the first version of startHttpServer
// connected ONE McpServer to ONE stateful transport for the whole process. The
// underlying MCP Server accepts `initialize` exactly once per instance, so a second
// client session was permanently rejected with "Server already initialized" --
// discovered live, via a real claude.ai connector attempt failing after a successful
// manual curl test had already "used up" the one allowed session.
const PORT = 18790;
const TOKEN = "multi-session-test-token";

async function connectClient(): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(new URL(`http://localhost:${PORT}/`), {
    requestInit: { headers: { authorization: `Bearer ${TOKEN}` } },
  });
  const client = new Client({ name: "test-client", version: "1.0.0" }, { capabilities: {} });
  await client.connect(transport);
  return client;
}

describe("startHttpServer serves multiple independent sessions", () => {
  let handle: Awaited<ReturnType<typeof startHttpServer>>;

  beforeAll(async () => {
    handle = await startHttpServer({ port: PORT, token: TOKEN });
  });

  afterAll(async () => {
    await handle.close();
  });

  it("a second client can initialize after a first client already has", async () => {
    const first = await connectClient();
    const firstTools = await first.listTools();
    expect(firstTools.tools.length).toBeGreaterThan(0);

    const second = await connectClient();
    const secondTools = await second.listTools();
    expect(secondTools.tools.length).toBeGreaterThan(0);

    await first.close();
    await second.close();
  });

  it("a third, fully independent session also succeeds (not a two-session fluke)", async () => {
    const client = await connectClient();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toContain("get_character");
    await client.close();
  });
});
