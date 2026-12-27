import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { Router } from "express";
import { requireAuth } from "../middleware/auth.middleware.js";
import { toolSchemas, type ToolName } from "../tools/tool-schemas.js";
import { logger } from "../utils/logger.js";
import { createTwiggyMcpServer } from "./server.js";

export const mcpRouter = Router();

// Authenticate EVERY MCP request across all HTTP methods before touching the transport.
mcpRouter.use(requireAuth);

/**
 * Stateless Streamable HTTP MCP transport mounted at /mcp.
 * Each POST creates a fresh McpServer bound strictly to `req.user!.id` via closure,
 * eliminating stale in-memory session leaks while remaining 100% spec-compliant.
 */
mcpRouter.post("/", async (req, res) => {
  // Reject unknown/spoofed tool arguments (e.g. `userId`, `price`) on both single
  // JSON-RPC requests and batch arrays before the SDK's non-strict wrapper strips them.
  const messages = Array.isArray(req.body) ? req.body : [req.body];
  for (const msg of messages) {
    if (
      msg &&
      typeof msg === "object" &&
      msg.method === "tools/call" &&
      typeof msg.params?.name === "string" &&
      msg.params.name in toolSchemas
    ) {
      const toolName = msg.params.name as ToolName;
      const strictCheck = toolSchemas[toolName].safeParse(
        msg.params.arguments ?? {},
      );
      if (!strictCheck.success) {
        const errorPayload = {
          jsonrpc: "2.0",
          id: msg.id ?? null,
          result: {
            isError: true,
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  error: {
                    code: "VALIDATION_ERROR",
                    message: "Invalid or disallowed tool arguments",
                    details: strictCheck.error.flatten(),
                  },
                }),
              },
            ],
          },
        };
        res.status(200).json(Array.isArray(req.body) ? [errorPayload] : errorPayload);
        return;
      }
    }
  }

  const userId = req.user!.id;
  const server = createTwiggyMcpServer(userId);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
  });

  res.on("close", () => {
    void transport.close();
    void server.close();
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    logger.error("MCP request handling error", {
      error: err instanceof Error ? err.message : String(err),
    });
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: "2.0",
        error: {
          code: -32603,
          message: "Internal MCP server error",
        },
        id: null,
      });
    }
  }
});

// Stateless mode does not maintain persistent GET SSE streams or DELETE sessions.
mcpRouter.get("/", (_req, res) => {
  res.status(405).json({
    jsonrpc: "2.0",
    error: {
      code: -32000,
      message: "Method not allowed: stateless Streamable HTTP server accepts POST /mcp.",
    },
    id: null,
  });
});

mcpRouter.delete("/", (_req, res) => {
  res.status(405).json({
    jsonrpc: "2.0",
    error: {
      code: -32000,
      message: "Method not allowed: stateless Streamable HTTP server does not store sessions.",
    },
    id: null,
  });
});
