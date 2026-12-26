import { useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { useSearchParams } from "react-router-dom";
import { dishImage } from "../utils/dishImages";

const API = import.meta.env.VITE_API_URL || "http://localhost:4000";

type Dish = {
  id: string;
  name: string;
  vegType: string;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  price: number;
  prepMinutes: number;
  rating: number;
  restaurantName: string;
  restaurantCity: string;
};

const CITIES = ["Bengaluru", "Chennai", "Delhi", "Hyderabad", "Mumbai", "Pune"];

export default function MenuPage() {
  const { token } = useAuth();
  const [dishes, setDishes] = useState<Dish[]>([]);
  const [cart, setCart] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [city, setCity] = useState("");
  const [vegType, setVegType] = useState("");
  const [search, setSearch] = useState("");
  const [spice, setSpice] = useState("");
  const [maxPrice, setMaxPrice] = useState("");
  const [adding, setAdding] = useState<string | null>(null);
  const [groupLink, setGroupLink] = useState<string | null>(null);
  const [searchParams] = useSearchParams();
  const groupToken = searchParams.get("group");
  const [sharedCart, setSharedCart] = useState<any>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  async function loadSharedCart() {
    if (!groupToken) return;
    const res = await fetch(`${API}/api/group-cart/${groupToken}`);
    const data = await res.json();
    if (res.ok) setSharedCart(data);
  }

  useEffect(() => { loadSharedCart(); }, [groupToken]);

  // SSE for live updates
  useEffect(() => {
    if (!groupToken) return;
    const es = new EventSource(`${API}/api/group-cart/${groupToken}/stream`);
    es.onmessage = (e) => {
      try {
        const data = JSON.parse(e.data);
        setSharedCart((prev: any) => ({ ...prev, ...data }));
      } catch {}
    };
    return () => es.close();
  }, [groupToken]);

  async function createGroupCart() {
    if (!token) return;
    const res = await fetch(`${API}/api/group-cart`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ city }),
    });
    const data = await res.json();
    if (res.ok) {
      setGroupLink(`${window.location.origin}/menu?group=${data.token}`);
    }
  }

  async function load() {
    setLoading(true);
    const params = new URLSearchParams();
    if (city) params.set("city", city);
    if (vegType) params.set("vegType", vegType);
    if (search) params.set("q", search);
    if (spice) params.set("spiceLevel", spice);
    if (maxPrice) params.set("maxPrice", maxPrice);
    params.set("limit", "60");
    const res = await fetch(`${API}/api/dishes?${params}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    const data = await res.json();
    setDishes(data.dishes || []);
    setLoading(false);
  }

  async function loadCart() {
    if (!token) return;
    const res = await fetch(`${API}/api/cart`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = await res.json();
    setCart(data);
  }

  useEffect(() => { load(); }, [city, vegType, spice, maxPrice]);
  useEffect(() => { loadCart(); }, [token]);

  async function addToCart(dishId: string) {
    if (!token) return;
    setAdding(dishId);
    if (groupToken) {
      const res = await fetch(`${API}/api/group-cart/${groupToken}/add`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ dishId, quantity: 1 }),
      });
      setAdding(null);
      if (res.ok) {
        await loadSharedCart();
      } else {
        const data = await res.json();
        alert(data.error || "Failed to add");
      }
      return;
    }
    const res = await fetch(`${API}/api/cart`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ dishId, quantity: 1 }),
    });
    const data = await res.json();
    setAdding(null);
    if (res.ok) {
      await loadCart();
      setDrawerOpen(true);
      if (data.warning) {
        alert(`Note: ${data.warning}`);
      }
    } else {
      alert(data.error || "Failed to add");
    }
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="bg-white shadow-sm px-6 py-4 flex items-center justify-between">
        <a href="/chat" className="text-xl font-bold text-brand-700">🍽️ Twiggy Genie</a>
        <nav className="flex gap-4 text-base font-medium">
          <a href="/chat" className="text-gray-600 hover:text-brand-600">Chat</a>
          <a href="/menu" className="text-brand-600 font-bold">Menu</a>
          <a href="/orders" className="text-gray-600 hover:text-brand-600">Orders</a>
          <a href="/profile" className="text-gray-600 hover:text-brand-600">Profile</a>
        </nav>
        <div className="flex items-center gap-3">
          <button
            onClick={createGroupCart}
            className="text-sm bg-green-100 text-green-700 px-3 py-2 rounded-lg hover:bg-green-200"
          >
            👥 Group Order
          </button>
          <button
            onClick={() => setDrawerOpen(true)}
            className={`p-2 rounded-lg bg-brand-100 text-brand-700 relative ${cart?.itemCount ? "after:content-[''] after:absolute after:-top-1 after:-right-1 after:w-3 after:h-3 after:bg-red-500 after:rounded-full" : ""}`}
          >
            🛒 {cart?.itemCount || 0}
          </button>
        </div>
      </header>

      {groupLink && (
        <div className="max-w-6xl mx-auto px-4 py-2">
          <div className="bg-green-50 border border-green-200 rounded-lg p-3 text-sm">
            <p className="font-semibold text-green-800">Group order created!</p>
            <p className="text-green-700 mt-1">Share this link: <a href={groupLink} className="underline">{groupLink}</a></p>
          </div>
        </div>
      )}
      {sharedCart && (
        <div className="max-w-6xl mx-auto px-4 py-4">
          <div className="bg-blue-50 border border-blue-200 rounded-xl p-4">
            <h2 className="font-bold text-blue-800 mb-2">👥 Shared Group Cart</h2>
            {sharedCart.items?.length === 0 ? (
              <p className="text-sm text-blue-600">No items yet. Add dishes below!</p>
            ) : (
              <>
                <ul className="space-y-2 mb-3">
                  {sharedCart.items.map((item: any, i: number) => (
                    <li key={i} className="flex justify-between text-sm">
                      <span>{item.dishName} (x{item.quantity})</span>
                      <span className="font-bold">₹{item.subtotal}</span>
                    </li>
                  ))}
                </ul>
                <p className="font-bold text-blue-800">Total: ₹{sharedCart.total}</p>
              </>
            )}
          </div>
        </div>
      )}
      <main className="max-w-6xl mx-auto px-4 py-6">
        <h1 className="text-2xl font-bold mb-4">Menu</h1>
        <div className="flex flex-wrap gap-3 mb-6">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && load()}
            placeholder="Search dishes..."
            className="border rounded-lg px-3 py-2 text-sm w-48"
          />
          <select value={city} onChange={(e) => setCity(e.target.value)} className="border rounded-lg px-3 py-2 text-sm">
            <option value="">All cities</option>
            {CITIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <select value={vegType} onChange={(e) => setVegType(e.target.value)} className="border rounded-lg px-3 py-2 text-sm">
            <option value="">All types</option>
            <option value="veg">Veg</option>
            <option value="nonveg">Non-Veg</option>
            <option value="egg">Egg</option>
          </select>
          <select value={spice} onChange={(e) => setSpice(e.target.value)} className="border rounded-lg px-3 py-2 text-sm">
            <option value="">Any spice</option>
            <option value="1">Mild</option>
            <option value="2">Medium</option>
            <option value="3">Spicy</option>
            <option value="4">Hot</option>
            <option value="5">Extra Hot</option>
          </select>
          <input
            type="number"
            value={maxPrice}
            onChange={(e) => setMaxPrice(e.target.value)}
            placeholder="Max price"
            className="border rounded-lg px-3 py-2 text-sm w-28"
          />
          <button onClick={load} className="bg-brand-600 text-white px-4 py-2 rounded-lg text-sm">Search</button>
        </div>
        {loading && <p className="text-gray-500">Loading...</p>}
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
          {dishes.map((d) => (
            <div key={d.id} className="bg-white rounded-xl shadow-sm overflow-hidden">
              <img
                src={dishImage(d.name)}
                alt={d.name}
                className="w-full h-32 object-cover"
                onError={(e) => { (e.target as HTMLImageElement).src = "https://images.unsplash.com/photo-1546069901-ba9599a7e63c?w=400&h=240&fit=crop"; }}
              />
              <div className="p-3">
                <h3 className="font-semibold text-sm">{d.name}</h3>
                <p className="text-xs text-gray-500">{d.restaurantName} · {d.restaurantCity}</p>
                <div className="flex items-center justify-between mt-2">
                  <span className="font-bold text-brand-700">₹{d.price}</span>
                  <span className="text-xs text-gray-400">⭐ {d.rating}</span>
                </div>
                <div className="flex gap-1 mt-1 flex-wrap">
                  <span className={`text-xs px-2 py-0.5 rounded-full ${d.vegType === "veg" ? "bg-green-100 text-green-700" : d.vegType === "egg" ? "bg-yellow-100 text-yellow-700" : "bg-red-100 text-red-700"}`}>{d.vegType}</span>
                  {d.jainFriendly && <span className="text-xs px-2 py-0.5 rounded-full bg-purple-100 text-purple-700">Jain</span>}
                  {d.spiceLevel >= 3 && <span className="text-xs px-2 py-0.5 rounded-full bg-orange-100 text-orange-700">🌶️ {d.spiceLevel}</span>}
                </div>
                <button
                  onClick={() => addToCart(d.id)}
                  disabled={adding === d.id}
                  className="mt-2 w-full bg-brand-600 text-white text-xs py-1.5 rounded-lg hover:bg-brand-700 disabled:opacity-50"
                >
                  {adding === d.id ? "Adding..." : "Add to cart"}
                </button>
              </div>
            </div>
          ))}
        </div>
        {!loading && dishes.length === 0 && <p className="text-gray-500 mt-8 text-center">No dishes found.</p>}
      </main>

      <div className={`fixed inset-0 z-50 ${drawerOpen ? "block" : "hidden"}`}>
        <div className="inset-0 bg-black bg-opacity-50 backdrop-blur-sm" onClick={() => setDrawerOpen(false)} />
        <div className="fixed inset-y-0 right-0 w-full max-w-md bg-white shadow-2xl flex flex-col">
          <div className="p-4 flex justify-between items-center border-b">
            <h2 className="font-bold text-lg">Your Cart</h2>
            <button onClick={() => setDrawerOpen(false)} className="text-gray-500 hover:text-gray-800">✕</button>
          </div>
          <div className="flex-1 overflow-y-auto p-4">
            {!cart || cart.items.length === 0 ? (
              <div className="text-center py-12">
                <p className="text-4xl mb-2">🛒</p>
                <p className="text-sm text-gray-500">Cart is empty</p>
              </div>
            ) : (
              <>
                <ul className="space-y-3">
                  {cart.items.map((item: any, i: number) => (
                    <li key={i} className="bg-gray-50 rounded-xl p-3 border border-gray-100">
                      <div className="flex justify-between items-start">
                        <div>
                          <p className="font-medium text-gray-900 text-sm">{item.dishName}</p>
                          <p className="text-xs text-gray-500">{item.restaurantName}</p>
                        </div>
                        <span className="text-sm font-bold text-brand-700">₹{item.subtotal}</span>
                      </div>
                      <div className="mt-1 text-xs text-gray-500">Qty: {item.quantity}</div>
                    </li>
                  ))}
                </ul>
                <div className="mt-4 pt-4 border-t border-gray-200">
                  <div className="flex justify-between items-center">
                    <p className="text-sm font-semibold text-gray-700">Total</p>
                    <p className="text-lg font-bold text-brand-700">₹{cart.total || 0}</p>
                  </div>
                  <p className="text-xs text-gray-500 mt-1">{cart.itemCount || 0} items</p>
                  <button
                    onClick={() => window.location.href = "/chat"}
                    className="mt-4 w-full bg-brand-600 text-white py-2 rounded-lg font-medium hover:bg-brand-700"
                  >
                    Go to chat to place order
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
