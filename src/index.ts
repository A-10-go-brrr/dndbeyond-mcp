#!/usr/bin/env node
import { startServer } from "./server.js";
import { startHttpServer } from "./http.js";

// Default (no DNDBEYOND_MCP_MODE) is stdio -- what dndtools, and any other local MCP
// client, already spawns. Opting into DNDBEYOND_MCP_MODE=http serves the read-only
// subset over the network instead; see src/http.ts.
async function main(): Promise<void> {
  if (process.env.DNDBEYOND_MCP_MODE === "http") {
    await startHttpServer({
      port: Number(process.env.PORT ?? 8788),
      token: process.env.DNDBEYOND_MCP_HTTP_TOKEN,
    });
  } else {
    await startServer();
  }
}

main().catch((error) => {
  console.error("dndbeyond-mcp: fatal error:", error);
  process.exit(1);
});
