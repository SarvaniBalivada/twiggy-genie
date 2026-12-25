import { useState, useEffect } from "react";
import { useAuth } from "../context/AuthContext";
import { Link } from "react-router-dom";

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:4000";

export default function OrdersPage() {
  const { token, user, logout } = useAuth();
  const [orders, setOrders] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!token) return;
    setLoading(true);
    fetch(`${API_URL}/api/orders/history`, { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => r.json())
      .then((d) => setOrders(d.orders || []))
      .catch(() => setOrders([]))
      .finally(() => setLoading(false));
  }, [token]);

  const statusColor: Record<string, string> = {
    PLACED: "bg-blue-100 text-blue-700",
    ACCEPTED: "bg-blue-100 text-blue-700",
    PREPARING: "bg-yellow-100 text-yellow-700",
    OUT_FOR_DELIVERY: "bg-orange-100 text-orange-700",
    DELIVERED: "bg-green-100 text-green-700",
    CANCELLED: "bg-red-100 text-red-700",
  };

  return (
    <div className="min-h-screen bg-gray-100">
      <header className="bg-white shadow-sm px-4 py-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="text-2xl">🍽️</span>
          <Link to="/" className="text-xl font-bold text-brand-700 hover:underline">Twiggy Genie</Link>
        </div>
        <div className="flex items-center gap-3 text-sm">
          <span className="text-gray-600">{user?.username || user?.email}</span>
          <Link to="/" className="text-brand-600 hover:underline px-2 py-1">Chat</Link>
          <Link to="/profile" className="text-brand-600 hover:underline px-2 py-1">Profile</Link>
          <button onClick={logout} className="text-red-600 hover:underline">Logout</button>
        </div>
      </header>

      <div className="max-w-3xl mx-auto px-4 py-8">
        <h1 className="text-2xl font-bold text-brand-700 mb-6">My Orders</h1>

        {loading && <p className="text-gray-500">Loading...</p>}

        {!loading && orders.length === 0 && (
          <p className="text-gray-500">No orders yet.</p>
        )}

        {!loading && orders.length > 0 && (
          <div className="space-y-4">
            {orders.map((o: any) => (
              <div key={o.id} className="bg-white p-4 rounded-xl shadow border">
                <div className="flex items-center justify-between mb-2">
                  <div>
                    <p className="font-semibold">Order #{o.id.slice(0, 8)}</p>
                    <p className="text-sm text-gray-600">{new Date(o.placedAt).toLocaleString()}</p>
                  </div>
                  <div className="text-right">
                    <span className={`px-2 py-0.5 rounded text-xs font-medium ${statusColor[o.status] || "bg-gray-100 text-gray-700"}`}>
                      {o.status}
                    </span>
                    <p className="font-bold mt-1">₹{o.totalAmount}</p>
                  </div>
                </div>
                {o.items && (
                  <div className="text-sm text-gray-700 border-t pt-2 mt-2">
                    {o.items.map((it: any) => (
                      <p key={it.id}>
                        {it.quantity}× {it.dishName} — ₹{it.subtotal} <span className="text-gray-500">({it.restaurantName})</span>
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
