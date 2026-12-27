import { ChatMessage } from "../types/chat";

export default function ChatWindow({ messages, loading, streaming }: { messages: ChatMessage[]; loading: boolean; streaming?: string }) {
  const cleanContent = (content: string) => {
    return content
      .split("\n")
      .filter((line) => {
        const trimmed = line.trim();
        if (!trimmed) return true;
        // Drop raw tool-result dumps that may leak into assistant text
        if (/^Tool\s/.test(trimmed)) return false;
        if (trimmed.startsWith("{") && trimmed.includes("confirmationId")) return false;
        if (trimmed.startsWith("{") && trimmed.includes("cartItem")) return false;
        return true;
      })
      .join("\n")
      .trim();
  };

  return (
    <div className="flex-1 overflow-y-auto p-4 space-y-4 bg-gradient-to-b from-gray-50/50 to-white">
      {messages.map((m, i) => (
        <div key={i} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"} items-end gap-2`}>
          {m.role !== "user" && (
            <div className="w-8 h-8 rounded-full bg-brand-100 flex items-center justify-center text-sm flex-shrink-0">🍽️</div>
          )}
          <div
            className={`max-w-[75%] px-4 py-3 rounded-2xl shadow-sm ${
              m.role === "user"
                ? "bg-gradient-to-r from-brand-600 to-brand-700 text-white rounded-br-md"
                : m.role === "tool"
                ? "bg-gray-100 text-gray-700 text-sm rounded-bl-md"
                : "bg-white border border-gray-100 rounded-bl-md"
            }`}
          >
            <p className="whitespace-pre-wrap leading-relaxed">{cleanContent(m.content)}</p>
            </div>
            {m.role === "user" && (
            <div className="w-8 h-8 rounded-full bg-brand-600 flex items-center justify-center text-sm text-white flex-shrink-0">👤</div>
          )}
        </div>
      ))}
      {streaming && (
        <div className="flex justify-start items-end gap-2">
          <div className="w-8 h-8 rounded-full bg-brand-100 flex items-center justify-center text-sm flex-shrink-0">🍽️</div>
          <div className="max-w-[75%] whitespace-pre-wrap bg-white border border-gray-100 px-4 py-3 rounded-2xl rounded-bl-md shadow-sm">{streaming}</div>
        </div>
      )}
      {loading && (
        <div className="flex justify-start items-end gap-2">
          <div className="w-8 h-8 rounded-full bg-brand-100 flex items-center justify-center text-sm flex-shrink-0">🍽️</div>
          <div className="bg-white border border-gray-100 px-4 py-3 rounded-2xl rounded-bl-md shadow-sm">
            <span className="inline-block w-4 h-4 border-2 border-brand-600 border-t-transparent rounded-full animate-spin" />
            <span className="ml-2 text-gray-500">Thinking...</span>
          </div>
        </div>
      )}
    </div>
  );
}
