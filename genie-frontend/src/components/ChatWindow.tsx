import { ChatMessage, ToolCall } from "../types/chat";

export default function ChatWindow({ messages, loading, streaming }: { messages: ChatMessage[]; loading: boolean; streaming?: string }) {
  return (
    <div className="flex-1 overflow-y-auto p-4 space-y-3">
      {messages.map((m, i) => (
        <div key={i} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
          <div
            className={`max-w-[80%] p-3 rounded-lg ${
              m.role === "user"
                ? "bg-brand-600 text-white"
                : m.role === "tool"
                ? "bg-gray-100 text-gray-700 text-sm"
                : "bg-white border shadow-sm"
            }`}
          >
            <p className="whitespace-pre-wrap">{m.content}</p>
            {m.toolCalls && m.toolCalls.length > 0 && (
              <div className="mt-2 text-xs text-gray-500">
                Used {m.toolCalls.length} tool(s)
              </div>
            )}
          </div>
        </div>
      ))}
      {streaming && (
        <div className="flex justify-start">
          <div className="max-w-[80%] whitespace-pre-wrap bg-white border p-3 rounded-lg">{streaming}</div>
        </div>
      )}
      {loading && (
        <div className="flex justify-start">
          <div className="bg-white border p-3 rounded-lg">
            <span className="inline-block w-4 h-4 border-2 border-brand-600 border-t-transparent rounded-full animate-spin" />
            <span className="ml-2 text-gray-500">Thinking...</span>
          </div>
        </div>
      )}
    </div>
  );
}
