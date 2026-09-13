import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildServer } from "../../src/server.js";

/** A representative sample of write tools that must never reach the HTTP transport. */
const SOME_WRITE_TOOLS = ["update_hp", "delete_character", "cast_spell", "update_currency", "setup_auth"];

/** A representative sample of read/reference tools the HTTP transport exists to serve. */
const SOME_READ_TOOLS = [
  "get_character",
  "list_characters",
  "list_campaigns",
  "get_campaign_characters",
  "search_spells",
  "search_monsters",
  "check_auth",
];

async function connectedClient(server: Awaited<ReturnType<typeof buildServer>>["server"]) {
  const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: "test-client", version: "1.0.0" }, { capabilities: {} });
  await client.connect(clientTransport);
  return client;
}

describe("buildServer({ includeWriteTools: false }) -- the HTTP/remote build", () => {
  let client: Client;
  let toolNames: string[];

  beforeAll(async () => {
    const { server } = await buildServer({ includeWriteTools: false });
    client = await connectedClient(server);
    toolNames = (await client.listTools()).tools.map((t) => t.name);
  });

  afterAll(async () => {
    await client.close();
  });

  it("excludes every character-mutating write tool", () => {
    for (const name of SOME_WRITE_TOOLS) expect(toolNames).not.toContain(name);
  });

  it("still exposes the read/reference tools", () => {
    for (const name of SOME_READ_TOOLS) expect(toolNames).toContain(name);
  });
});

describe("buildServer() default -- the stdio build dndtools spawns", () => {
  let client: Client;
  let toolNames: string[];

  beforeAll(async () => {
    const { server } = await buildServer();
    client = await connectedClient(server);
    toolNames = (await client.listTools()).tools.map((t) => t.name);
  });

  afterAll(async () => {
    await client.close();
  });

  it("keeps the full read+write surface (unaffected by the read-only build)", () => {
    for (const name of [...SOME_WRITE_TOOLS, ...SOME_READ_TOOLS]) expect(toolNames).toContain(name);
  });
});
