import { ToolCall } from "../types/chat";

export default function ToolTrace({ toolCalls }: { toolCalls: ToolCall[] }) {
  return (
    <div className="p-4 border-b bg-gray-50">
      <h3 className="font-semibold text-sm text-gray-700 mb-2">Tool Execution Trace</h3>
      {toolCalls.length === 0 ? (
        <p className="text-xs text-gray-500">No tools called yet.</p>
      ) : (
        <ul className="space-y-1">
          {toolCalls.map((tc, i) => (
            <li key={i} className="text-xs text-gray-600">
              <span className="font-mono text-brand-700">{tc.name}</span>
              {tc.args && Object.keys(tc.args).length > 0 && (
                <span className="text-gray-500"> ({JSON.stringify(tc.args).slice(0, 80)})</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
