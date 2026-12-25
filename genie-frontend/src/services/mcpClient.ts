/**
 * Minimal MCP Streamable HTTP client for the browser.
 * Talks to the Twiggy MCP server over JSON-RPC with a bearer token.
 */
export interface MCPTool {
  name: string;
  description?: string;
  inputSchema?: any;
}

export interface MCPToolResult {
  content?: Array<{ type: string; text?: string }>;
  isError?: boolean;
  structuredContent?: unknown;
}

export class MCPClient {
  private baseUrl: string;
  private token: string | null = null;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl;
  }

  setToken(token: string | null) {
    this.token = token;
  }

  getToken(): string | null {
    return this.token;
  }

  private async rpc(id: number, method: string, params?: any): Promise<any> {
    if (!this.token) throw new Error("Not authenticated: no MCP token");
    const res = await fetch(`${this.baseUrl}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${this.token}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
    });
    const text = await res.text();

    if (!res.ok) {
      throw new Error(`MCP error: HTTP ${res.status} ${text.slice(0, 200)}`);
    }

    // Parse SSE "data: {...}" line or plain JSON body
    const match = text.match(/data:\s*(\{[\s\S]*\})/);
    const jsonText = match ? match[1] : text.trim();
    let raw: any;
    try {
      raw = JSON.parse(jsonText);
    } catch (e) {
      throw new Error(`MCP error: Invalid JSON response: ${text.slice(0, 200)}`);
    }
    if (raw.error) {
      throw new Error(`MCP error: ${raw.error.message || JSON.stringify(raw.error)}`);
    }
    return raw.result;
  }

  async listTools(): Promise<MCPTool[]> {
    const result = await this.rpc(1, "tools/list", {});
    return result.tools || [];
  }

  async callTool(name: string, args: any): Promise<MCPToolResult> {
    const result = await this.rpc(2, "tools/call", { name, arguments: args });
    return result;
  }
}

export const mcpClient = new MCPClient(import.meta.env?.VITE_MCP_URL || "http://localhost:4001");
