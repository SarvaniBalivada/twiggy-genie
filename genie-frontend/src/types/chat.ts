export interface ToolCall {
  name: string;
  args: any;
  result?: any;
}

export interface ChatMessage {
  role: "user" | "assistant" | "tool";
  content: string;
  toolCalls?: ToolCall[];
}
