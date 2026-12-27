import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { env } from "../config/env.js";

export function resolveMcpServerUrl(): string {
  return env.MCP_SERVER_URL ?? `http://127.0.0.1:${env.PORT}/mcp`;
}

export interface ConnectedMcpClient {
  client: Client;
  close: () => Promise<void>;
}

/**
 * Connects to the existing remote Streamable HTTP MCP server (/mcp)
 * authenticating strictly with the caller's verified Bearer token.
 * Never logs the raw token.
 */
export async function connectToTwiggyMcp(
  bearerToken: string,
  serverUrl = resolveMcpServerUrl(),
): Promise<ConnectedMcpClient> {
  const client = new Client({
    name: "twiggy-genie-agent",
    version: "1.0.0",
  });

  const transport = new StreamableHTTPClientTransport(new URL(serverUrl), {
    requestInit: {
      headers: {
        Authorization: `Bearer ${bearerToken}`,
      },
    },
  });

  await client.connect(transport);

  return {
    client,
    close: async () => {
      try {
        await client.close();
      } catch {
        // Ignore close errors during cleanup
      }
    },
  };
}
