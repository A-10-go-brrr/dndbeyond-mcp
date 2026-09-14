import { createServer, type IncomingMessage } from "node:http";
import { Readable } from "node:stream";
import { randomUUID } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { buildServer, createDdbClient } from "./server.js";

/**
 * Cheap second layer behind whatever network-level gate (e.g. Cloudflare Access)
 * fronts this endpoint -- not a substitute for one. There is no per-caller D&D Beyond
 * auth here (the whole server shares one cookie), so anyone who can open a TCP
 * connection to this port can call every tool it exposes unless both this token AND
 * the network gate check out.
 */
export function isAuthorized(authHeader: string | undefined, expectedToken: string): boolean {
  if (!authHeader) return false;
  const [scheme, token] = authHeader.split(" ");
  return scheme === "Bearer" && token === expectedToken;
}

function toFetchHeaders(nodeHeaders: IncomingMessage["headers"]): Headers {
  const headers = new Headers();
  for (const [key, value] of Object.entries(nodeHeaders)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const v of value) headers.append(key, v);
    } else {
      headers.set(key, value);
    }
  }
  return headers;
}

export interface HttpServerOptions {
  port: number;
  /** Bearer token required on every request (Authorization: Bearer <token>). Strongly
   *  recommended -- omitting it (undefined) disables the check and logs a warning. */
  token?: string;
}

interface SessionEntry {
  server: McpServer;
  transport: WebStandardStreamableHTTPServerTransport;
}

export interface HttpServerHandle {
  /** Closes the HTTP listener and every open session's McpServer, without exiting the
   *  process -- what the SIGINT/SIGTERM handler uses, and what a test's teardown
   *  should call directly instead of sending a real signal. */
  close(): Promise<void>;
}

/**
 * Serve the read-only tool/resource/prompt subset (`buildServer({ includeWriteTools:
 * false })`) over MCP's Streamable HTTP transport, for a remote client (e.g. Claude
 * Desktop's remote connector, or claude.ai) reaching in over the internet. Unlike
 * `startServer` (stdio, local-only), this is meant to sit behind a network-level gate
 * -- see README "Remote (HTTP) mode" for the deployment this is designed for
 * (Cloudflare Tunnel + Access in front, plus the bearer token here as defense in depth).
 *
 * One `McpServer` per session, not one shared for the process: the underlying MCP
 * `Server` accepts the `initialize` handshake exactly ONCE per instance, so a single
 * shared instance would let the first client's session through and permanently reject
 * (`"Server already initialized"`) every session after it. Sessions are tracked by the
 * `Mcp-Session-Id` the transport assigns on `initialize`; the `DdbClient` (cache/circuit
 * breaker/rate limiter) IS shared across all of them, protecting the one real D&D
 * Beyond account behind this server regardless of how many sessions are open.
 */
export async function startHttpServer(opts: HttpServerOptions): Promise<HttpServerHandle> {
  const client = createDdbClient();
  const sessions = new Map<string, SessionEntry>();

  const httpServer = createServer((req, res) => {
    void (async () => {
      try {
        if (opts.token && !isAuthorized(req.headers.authorization, opts.token)) {
          res.writeHead(401, { "content-type": "text/plain" }).end("Unauthorized");
          return;
        }

        const sessionIdHeader = req.headers["mcp-session-id"];
        const sessionId = typeof sessionIdHeader === "string" ? sessionIdHeader : undefined;
        let entry = sessionId ? sessions.get(sessionId) : undefined;

        if (!entry) {
          const { server } = await buildServer({ includeWriteTools: false, client });
          const transport = new WebStandardStreamableHTTPServerTransport({
            sessionIdGenerator: () => randomUUID(),
            onsessioninitialized: (sid) => {
              sessions.set(sid, entry as SessionEntry);
            },
            onsessionclosed: (sid) => {
              sessions.delete(sid);
            },
          });
          entry = { server, transport };
          await server.connect(transport);
        }

        const url = `http://${req.headers.host ?? "localhost"}${req.url ?? "/"}`;
        const hasBody = req.method !== "GET" && req.method !== "HEAD";
        const request = new Request(url, {
          method: req.method,
          headers: toFetchHeaders(req.headers),
          // @ts-expect-error -- Node's Request accepts a Node ReadableStream body with
          // duplex: "half"; the DOM lib types this ctor doesn't know about `duplex`.
          body: hasBody ? Readable.toWeb(req) : undefined,
          duplex: hasBody ? "half" : undefined,
        });
        const response = await entry.transport.handleRequest(request);
        res.writeHead(response.status, Object.fromEntries(response.headers));
        if (response.body) {
          for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
            res.write(chunk);
          }
        }
        res.end();
      } catch (err) {
        console.error("dndbeyond-mcp http: request failed:", err);
        if (!res.headersSent) res.writeHead(500, { "content-type": "text/plain" });
        res.end("Internal Server Error");
      }
    })();
  });

  await new Promise<void>((resolve) => httpServer.listen(opts.port, resolve));
  console.error(
    `dndbeyond-mcp: HTTP (read-only) server listening on :${opts.port}` +
      (opts.token ? " (bearer token required)" : " (WARNING: DNDBEYOND_MCP_HTTP_TOKEN not set -- unauthenticated)"),
  );

  const close = async () => {
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    await Promise.all([...sessions.values()].map(({ server }) => server.close()));
  };

  const shutdown = async () => {
    console.error("dndbeyond-mcp: shutting down HTTP server...");
    await close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  return { close };
}
