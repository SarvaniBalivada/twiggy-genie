import { useState, useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { ChatMessage, ToolCall } from "../types/chat";
import { MCPClient } from "../services/mcpClient";
import ChatWindow from "../components/ChatWindow";
import CartPanel from "../components/CartPanel";
import ToolTracePanel from "../components/ToolTracePanel";

export default function ChatPage() {
  const { user, token, logout, updateProfile } = useAuth();
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      role: "assistant",
      content: "Hi! I'm Twiggy Genie 🍽️. I can help you find food, manage your cart, and place orders. What would you like to order today?",
    },
  ]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [cart, setCart] = useState<any>({ items: [], total: 0, itemCount: 0 });
  const [addresses, setAddresses] = useState<any[]>([]);
  const [language, setLanguage] = useState<"english" | "hinglish">("english");
  const [selectedAddressId, setSelectedAddressId] = useState<string>("");
  const [profile, setProfile] = useState<any>(() => ({ ...(user || {}), ...(user?.profile || {}) }));
  const [preview, setPreview] = useState<any>(null);
  const [streamText, setStreamText] = useState("");
  const [fallbackReason, setFallbackReason] = useState<string | null>(null);
  const [listening, setListening] = useState(false);

  const mcpRef = useRef<MCPClient | null>(null);
  if (!mcpRef.current) {
    mcpRef.current = new MCPClient(import.meta.env.VITE_MCP_URL || "http://localhost:4001");
  }
  const mcp = mcpRef.current;

  useEffect(() => {
    mcp.setToken(token);
  }, [token, mcp]);

  useEffect(() => {
    setProfile({ ...(user || {}), ...(user?.profile || {}) });

  }, [user]);

  useEffect(() => {
    if (!token) return;
    const apiUrl = import.meta.env.VITE_API_URL || "http://localhost:4000";
    fetch(`${apiUrl}/api/chat/history`, { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => r.json())
      .then((data) => {
        if (data.messages && data.messages.length > 0) {
          setMessages(data.messages.map((m: any) => ({ role: m.role, content: m.content, toolCalls: m.toolCalls })));
        }
      })
      .catch(() => {});
  }, [token]);

  useEffect(() => {
    if (!token) return;
    const apiUrl = import.meta.env.VITE_API_URL || "http://localhost:4000";
    fetch(`${apiUrl}/api/users/addresses`, { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => r.json())
      .then((data) => {
        const list = data.addresses || data || [];
        setAddresses(list);
        const def = list.find((a: any) => a.isDefault) || list[0];
        if (def) {
          setSelectedAddressId(def.id);

        }
      })
      .catch(() => {});
  }, [token]);

  function handleAddressChange(id: string) {
    setSelectedAddressId(id);
    const addr = addresses.find((a) => a.id === id);

  }

  useEffect(() => {
    refreshCart();

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible" && token) {
        refreshCart();
      }
    };

    const handleFocus = () => {
      if (token) {
        refreshCart();
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    document.addEventListener("focus", handleFocus);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      document.removeEventListener("focus", handleFocus);
    };
  }, [token]);

  async function refreshCart() {
    if (!token) return;
    const apiUrl = import.meta.env.VITE_API_URL || "http://localhost:4000";
     try {
       const res = await fetch(`${apiUrl}/api/cart/`, {
         headers: { Authorization: `Bearer ${token}` },
       });
       const data = await res.json();
       console.log("refreshCart", res.status, data);
       setCart(data);
     } catch (e) { console.error("refreshCart error", e); }
  }

  async function updateQuantity(dishId: string, quantity: number) {
    if (!token) return;
    const apiUrl = import.meta.env.VITE_API_URL || "http://localhost:4000";
    try {
      const res = await fetch(`${apiUrl}/api/cart/${dishId}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ quantity }),
      });
      const data = await res.json();
      if (data.error) {
        console.error("updateQuantity error", data.error);
        return;
      }
      await refreshCart();
    } catch (e) { console.error("updateQuantity error", e); }
  }

  async function handleSend() {
    if (!input.trim() || loading || !token) return;
    const userMsg: ChatMessage = { role: "user", content: input };
    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setLoading(true);
    setStreamText("");
    setFallbackReason(null);

    try {
      const apiUrl = import.meta.env.VITE_API_URL || "http://localhost:4000";
      const res = await fetch(`${apiUrl}/api/agent/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ messages: [...messages, userMsg], stream: false, language }),
      });
      const data = await res.json();
      const reply = data.choices?.[0]?.message?.content || "I processed your request.";
      const toolCallsResult: ToolCall[] = (data.toolCalls || []).map((tc: any) => ({
        name: tc.name,
        args: tc.args,
        result: tc.result,
      }));
      setStreamText("");
      setMessages((prev) => [...prev, { role: "assistant", content: reply, toolCalls: toolCallsResult }]);
      await refreshCart();
      const previewCall = toolCallsResult.find((tc) => tc.name === "preview_order");
      if (previewCall?.result?.confirmationId) {
        setPreview(previewCall.result);
      }
      if (toolCallsResult.find((tc) => tc.name === "clear_cart")) {
        setPreview(null);
      }
    } catch (err: any) {
      setStreamText("");
      setFallbackReason("Unexpected client error");
      setMessages((prev) => [...prev, { role: "assistant", content: `Sorry, I encountered an error: ${err.message}` }]);
    } finally {
      setLoading(false);
    }
  }

  async function handleConfirm() {
    if (!preview?.confirmationId || !token || loading) return;
    mcp.setToken(token);
    setLoading(true);
    const apiUrl = import.meta.env.VITE_API_URL || "http://localhost:4000";
    const saveUserMsg = () =>
      fetch(`${apiUrl}/api/chat/message`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ role: "user", content: "Place my order" }),
      }).catch(() => {});
    const saveAssistantMsg = (content: string) =>
      fetch(`${apiUrl}/api/chat/message`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ role: "assistant", content }),
      }).catch(() => {});
    try {
      saveUserMsg();
      const res = await mcp.callTool("place_order", {
        confirmationId: preview.confirmationId,
        highValueConfirmed: !!preview.requiresHighValueConfirm,
      });
      const isError = res.isError === true;
      const text = res.content?.[0]?.text || "";
      let parsed: any = {};
      if (text) {
        try { parsed = JSON.parse(text); } catch { parsed = {}; }
      }
      const order = parsed.order;
      const errorMsg = parsed.error || (isError ? text : null);
      if (errorMsg) {
        setMessages((prev) => [
          ...prev,
          { role: "assistant", content: `Failed to place order: ${errorMsg}` },
        ]);
        saveAssistantMsg(`Failed to place order: ${errorMsg}`);
      } else {
        setMessages((prev) => [
          ...prev,
          { role: "assistant", content: `Order placed! Order ID: ${order?.id || "N/A"}` },
        ]);
        saveAssistantMsg(`Order placed! Order ID: ${order?.id || "N/A"}`);
      }
      setPreview(null);
      await refreshCart();
    } catch (err: any) {
      setMessages((prev) => [...prev, { role: "assistant", content: `Failed to place order: ${err.message}` }]);
      saveAssistantMsg(`Failed to place order: ${err.message}`);
    } finally {
      setLoading(false);
    }
  }

  async function handlePlaceOrder() {
    if (!token) return;
    const placeMsg: ChatMessage = { role: "user", content: "Place my order" };
    setMessages((prev) => [...prev, placeMsg]);
    setLoading(true);
    const apiUrl = import.meta.env.VITE_API_URL || "http://localhost:4000";
    try {
      const res = await fetch(`${apiUrl}/api/agent/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ messages: [...messages, placeMsg], stream: false, language }),
      });
      const data = await res.json();
      const reply = data.choices?.[0]?.message?.content || "Order placed.";
      setMessages((prev) => [...prev, { role: "assistant", content: reply }]);
      await refreshCart();
    } catch (err: any) {
      setMessages((prev) => [...prev, { role: "assistant", content: `Sorry, I encountered an error: ${err.message}` }]);
    } finally {
      setLoading(false);
    }
  }

  async function handleCancel() {
    setPreview(null);
    const cancelMsg: ChatMessage = { role: "user", content: "Cancel the order" };
    setMessages((prev) => [...prev, cancelMsg]);
    setLoading(true);
    const apiUrl = import.meta.env.VITE_API_URL || "http://localhost:4000";
    try {
      const res = await fetch(`${apiUrl}/api/agent/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ messages: [...messages, cancelMsg], stream: false, language }),
      });
      const data = await res.json();
      const reply = data.choices?.[0]?.message?.content || "Order cancelled.";
      setMessages((prev) => [...prev, { role: "assistant", content: reply }]);
      await refreshCart();
    } catch (err: any) {
      setMessages((prev) => [...prev, { role: "assistant", content: `Sorry, I encountered an error: ${err.message}` }]);
    } finally {
      setLoading(false);
    }
  }

  async function handleUpdateProfile(field: string, value: string) {
    const updated = { ...profile, [field]: value };
    setProfile(updated);
    await updateProfile({ [field]: value });
  }

  return (
    <div className="min-h-screen bg-gradient-to-b from-gray-50 to-gray-100">
      <header className="bg-white/80 backdrop-blur-md shadow-sm px-4 py-3 flex items-center justify-between sticky top-0 z-10 border-b border-gray-200">
        <div className="flex items-center gap-2">
          <Link to="/chat" className="flex items-center gap-2">
            <span className="text-2xl">🍽️</span>
            <h1 className="text-xl font-bold bg-gradient-to-r from-brand-600 to-brand-700 bg-clip-text text-transparent">Twiggy Genie</h1>
          </Link>
        </div>
        <div className="flex items-center gap-3 text-sm">
          <Link to="/profile" className="text-brand-600 hover:underline px-2 py-1">Profile</Link>
          <Link to="/menu" className="text-brand-600 hover:underline px-2 py-1">Menu</Link>
          <Link to="/orders" className="text-brand-600 hover:underline px-2 py-1">Orders</Link>

          <span className="text-gray-600">{user?.username || user?.email}</span>
          {addresses.length > 0 && (
            <select
              value={selectedAddressId}
              onChange={(e) => handleAddressChange(e.target.value)}
              className="text-xs border rounded px-2 py-1"
              title="Delivery address"
            >
              <option value="">Select delivery address</option>
              {addresses.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label || a.address} {a.city ? `(${a.city})` : ""}
                </option>
              ))}
            </select>
          )}

          {(addresses.length > 0 && selectedAddressId) && (
            <span className="text-xs text-brand-600 truncate max-w-xs">
              📍 {addresses.find((a) => a.id === selectedAddressId)?.label || addresses.find((a) => a.id === selectedAddressId)?.address}
            </span>
          )}
          <button
            onClick={() => setLanguage((l) => (l === "english" ? "hinglish" : "english"))}
            className="text-sm border border-brand-300 text-brand-700 px-2 py-1 rounded-lg hover:bg-brand-50"
          >
            {language === "english" ? "EN → HI" : "HI → EN"}
          </button>
          <button onClick={logout} className="text-red-600 hover:underline">Logout</button>
        </div>
      </header>

      <div className="flex h-[calc(100vh-64px)]">
        <div className="flex-1 flex flex-col">
          {fallbackReason ? (
            <div className="mx-4 mt-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              <strong>Fallback mode:</strong>{" "}
              {`LLM unavailable (${fallbackReason}). `}
              Genie is using the deterministic fallback (not an AI agent). Safety and confirmation checks still apply.
            </div>
          ) : null}
          <ChatWindow messages={messages} loading={loading} streaming={streamText} />
          <div className="p-4 bg-white border-t">
            {preview && (
              <div className="mb-3 p-4 bg-gradient-to-r from-brand-50 to-orange-50 border border-brand-200 rounded-xl shadow-sm">
                <p className="font-semibold text-brand-800 text-lg">📦 Order Preview</p>
                <p className="text-gray-700 mt-1">Total: <span className="font-bold text-brand-700">₹{preview.total}</span></p>
                {preview.requiresHighValueConfirm && (
                  <p className="text-sm text-red-700 font-medium mt-1">
                    {preview.exceedsBudget
                      ? `This exceeds your budget of ₹${preview.budget}. Please confirm to proceed.`
                      : "This order exceeds ₹2,000. Please confirm to proceed."}
                  </p>
                )}
                <p className="text-sm text-gray-500 mt-1">Confirmation: {preview.confirmationId}</p>
                <div className="flex gap-2 mt-3">
                  <button
                    onClick={handleConfirm}
                    disabled={loading || !token}
                    className="bg-gradient-to-r from-brand-600 to-brand-700 text-white px-5 py-2 rounded-lg hover:from-brand-700 hover:to-brand-800 disabled:opacity-50 font-medium shadow-md transition"
                  >
                    {loading ? "Placing..." : "✅ Confirm Order"}
                  </button>
                  <button
                    onClick={handleCancel}
                    disabled={loading || !token}
                    className="bg-gray-200 text-gray-700 px-5 py-2 rounded-lg hover:bg-gray-300 disabled:opacity-50 font-medium transition"
                  >
                    ❌ Cancel
                  </button>
                </div>
              </div>
            )}
            <div className="flex gap-2">
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleSend()}
                placeholder="Ask Twiggy Genie..."
                className="flex-1 px-4 py-3 border border-gray-200 rounded-xl shadow-sm focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-transparent transition"
                disabled={loading || !token}
              />
              <button
                onClick={() => {
                  const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
                  if (!SR) { alert("Speech recognition not supported."); return; }
                  if (listening) { setListening(false); return; }
                  const rec = new SR();
                  rec.lang = "en-IN";
                  rec.interimResults = false;
                  rec.onstart = () => setListening(true);
                  rec.onresult = (e: any) => { setInput(e.results[0][0].transcript); setListening(false); };
                  rec.onerror = () => setListening(false);
                  rec.onend = () => setListening(false);
                  rec.start();
                }}
                disabled={loading || !token}
                className={"px-4 py-3 rounded-xl border transition " + (listening ? "bg-red-100 text-red-700 border-red-300 animate-pulse" : "bg-white text-gray-700 border-gray-200 hover:bg-gray-50")}
                title="Voice input"
              >
                {listening ? "⏹" : "🎤"}
              </button>
              <button
                onClick={handleSend}
                disabled={loading || !input.trim() || !token}
                className="bg-gradient-to-r from-brand-600 to-brand-700 text-white px-6 py-3 rounded-xl hover:from-brand-700 hover:to-brand-800 disabled:opacity-50 font-medium shadow-md transition transform hover:scale-105"
              >
                {loading ? "..." : "Send"}
              </button>
            </div>
            {!token && (
              <p className="mt-2 text-xs text-red-600">Not authenticated. Please log in.</p>
            )}
          </div>
        </div>

        <div className="w-80 bg-white border-l flex flex-col shadow-lg">
          <div className="flex-1 overflow-y-auto">
            <ToolTracePanel messages={messages} />
            <div className="pt-4 border-t border-gray-200">
              <div className="bg-gradient-to-r from-brand-600 to-brand-700 text-white px-4 py-3 sticky top-0 z-10">
                <h2 className="font-bold text-lg">🛒 Your Cart</h2>
              </div>
              <div className="flex-1 overflow-y-auto px-2 pb-4">
                <CartPanel cart={cart} onPlaceOrder={handlePlaceOrder} onQuantityChange={updateQuantity} />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}








