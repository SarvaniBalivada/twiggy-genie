import { useState, useEffect } from "react";
import { useAuth } from "../context/AuthContext";
import { Link } from "react-router-dom";

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:4000";

export default function OrdersPage() {
  const { token, user, logout } = useAuth();
  const [orders, setOrders] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);

  const ACTIVE_STATUSES = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY"];

  const fetchOrders = () => {
    if (!token) return;
    fetch(`${API_URL}/api/orders/history`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    })
      .then((r) => r.json())
      .then((d) => setOrders(d.orders || []))
      .catch(() => setOrders([]));
  };

  useEffect(() => {
    fetchOrders();

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible" && token) {
        fetchOrders();
      }
    };

    const handleFocus = () => {
      if (token) {
        fetchOrders();
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    document.addEventListener("focus", handleFocus);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      document.removeEventListener("focus", handleFocus);
    };
  }, [token]);

  async function handleCancelOrder(orderId: string) {
    if (!window.confirm("Cancel this order?")) return;
    setLoading(true);
    try {
      const res = await fetch(`${API_URL}/api/orders/${orderId}/cancel`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        alert(d.error || "Could not cancel order");
        return;
      }
      fetchOrders();
    } catch (err: any) {
      alert(err.message || "Could not cancel order");
    } finally {
      setLoading(false);
    }
  }

  const statusColor: Record<string, string> = {
    PLACED: "bg-blue-100 text-blue-700",
    ACCEPTED: "bg-blue-100 text-blue-700",
    PREPARING: "bg-yellow-100 text-yellow-700",
    OUT_FOR_DELIVERY: "bg-orange-100 text-orange-700",
    DELIVERED: "bg-green-100 text-green-700",
    CANCELLED: "bg-red-100 text-red-700",
  };

  const statusEmoji: Record<string, string> = {
    PLACED: "📋",
    ACCEPTED: "✅",
    PREPARING: "👨‍🍳",
    OUT_FOR_DELIVERY: "🛵",
    DELIVERED: "🎉",
    CANCELLED: "❌",
  };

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
          <span className="text-gray-600">{user?.username || user?.email}</span>
          <Link to="/chat" className="text-brand-600 hover:underline px-2 py-1">Chat</Link>
          <Link to="/profile" className="text-brand-600 hover:underline px-2 py-1">Profile</Link>
          <button onClick={logout} className="text-red-600 hover:underline">Logout</button>
        </div>
      </header>

      <div className="max-w-3xl mx-auto px-4 py-8">
        <h1 className="text-2xl font-bold text-gray-900 mb-6">📦 My Orders</h1>

        {loading && (
          <div className="flex justify-center py-12">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-brand-600"></div>
          </div>
        )}

        {!loading && orders.length === 0 && (
          <div className="text-center py-12">
            <p className="text-5xl mb-4">🛒</p>
            <p className="text-gray-500 text-lg">No orders yet.</p>
            <Link to="/chat" className="mt-4 inline-block bg-brand-600 text-white px-6 py-2 rounded-full hover:bg-brand-700 transition">Start Ordering</Link>
          </div>
        )}

        {!loading && orders.length > 0 && (
          <div className="space-y-4">
            {orders.map((o: any) => (
              <div key={o.id} className="bg-white p-5 rounded-2xl shadow-md border border-gray-100 hover:shadow-lg transition">
                <div className="flex items-center justify-between mb-3">
                  <div>
                    <p className="font-semibold text-gray-900">Order #{o.id.slice(0, 8)}</p>
                    <p className="text-sm text-gray-500">{new Date(o.placedAt).toLocaleString()}</p>
                  </div>
                  <div className="text-right">
                    <span className={`px-3 py-1 rounded-full text-xs font-medium ${statusColor[o.status] || "bg-gray-100 text-gray-700"}`}>
                      {statusEmoji[o.status] || "📦"} {o.status}
                    </span>
                    <p className="font-bold mt-2 text-brand-700">₹{o.totalAmount}</p>
                  </div>
                  {ACTIVE_STATUSES.includes(o.status) && (
                    <button
                      onClick={() => handleCancelOrder(o.id)}
                      disabled={loading}
                      className="bg-red-600 text-white px-3 py-1 rounded text-xs font-medium hover:bg-red-700 disabled:opacity-50 transition"
                    >
                      Cancel Order
                    </button>
                  )}
                </div>
                {o.items && (
                  <div className="text-sm text-gray-700 border-t pt-3 mt-2 space-y-1">
                    {o.items.map((it: any) => (
                      <p key={it.id} className="flex justify-between">
                        <span>{it.quantity}× {it.dishName} <span className="text-gray-400">({it.restaurantName})</span></span>
                        <span className="font-medium">₹{it.subtotal}</span>
                      </p>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
