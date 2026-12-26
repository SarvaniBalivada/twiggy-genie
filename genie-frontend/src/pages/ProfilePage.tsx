import { useState, useEffect } from "react";
import { useAuth } from "../context/AuthContext";
import { Link } from "react-router-dom";

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:4000";

export default function ProfilePage() {
  const { user, token, updateProfile, logout } = useAuth();
  const [tab, setTab] = useState("personal");
  const [profile, setProfile] = useState(user?.profile || {});
  const [addresses, setAddresses] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [gettingLocation, setGettingLocation] = useState(false);
  const [editId, setEditId] = useState(null);
  const [f, setF] = useState({ label: "Home", address: "", city: "", latitude: "", longitude: "", isDefault: false });

  useEffect(() => { setProfile(user?.profile || {}); fetchAddr(); }, [user, token]);

  async function fetchAddr() {
    if (!token) return;
    try { const r = await fetch(API_URL + "/api/users/addresses", { headers: { Authorization: "Bearer " + token } }); const d = await r.json(); setAddresses(d.addresses || []); } catch {}
  }

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault(); setLoading(true); setMsg("");
    try {
      const al = profile.allergens ? String(profile.allergens).split(",").map(s => s.trim()).filter(Boolean) : [];
      await updateProfile({ diet: profile.diet, allergens: al, budget: profile.budget ? Number(profile.budget) : undefined, city: profile.city });
      setMsg("Saved.");
    } catch { setMsg("Failed."); } finally { setLoading(false); }
  }

  async function setDefault(id: string) {
    if (!token) return;
    await fetch(API_URL + "/api/users/addresses/" + id, { method: "PATCH", headers: { "Content-Type": "application/json", Authorization: "Bearer " + token }, body: JSON.stringify({ isDefault: true }) });
    fetchAddr();
  }

  async function delAddr(id: string) {
    if (!token || !confirm("Delete?")) return;
    await fetch(API_URL + "/api/users/addresses/" + id, { method: "DELETE", headers: { Authorization: "Bearer " + token } });
    fetchAddr();
  }

  function openAdd() { setEditId(null); setF({ label: "Home", address: "", city: "", latitude: "", longitude: "", isDefault: false }); setShowForm(true); }
  async function useCurrentLocation() {
    if (!navigator.geolocation) {
      setMsg("Geolocation not supported.");
      return;
    }
    setGettingLocation(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        setF({...f, latitude: lat.toString(), longitude: lng.toString()});
        try {
          const resp = await fetch("https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=" + lat + "&lon=" + lng + "&zoom=18", {
            headers: { "Accept-Language": "en", "User-Agent": "TwiggyGenie/1.0" }
          });
          const data = await resp.json();
          const addr = data.address || {};
          const street = addr.house_number ? addr.house_number + " " + (addr.road || "") : (addr.road || "");
          setF({...f, address: street, city: addr.city || addr.town || addr.village || data.address?.county || ""});
          setMsg("Current location captured and address filled.");
        } catch (e) {
          setMsg("Location captured. Please fill street and city manually.");
        }
        setGettingLocation(false);
      },
      (err) => {
        setGettingLocation(false);
        setMsg("Unable to get current location.");
      },
      { enableHighAccuracy: true }
    );
  }

  function openEdit(a: any) { setEditId(a.id); setF({ label: a.label || "Home", address: a.address || "", city: a.city || "", latitude: a.latitude || "", longitude: a.longitude || "", isDefault: !!a.isDefault }); setShowForm(true); }

  async function saveAddr(e: React.FormEvent) {
    e.preventDefault(); if (!token) return; setLoading(true);
    try {
      const body = { label: f.label, address: f.address, city: f.city || undefined, latitude: f.latitude ? Number(f.latitude) : undefined, longitude: f.longitude ? Number(f.longitude) : undefined, isDefault: f.isDefault };
      const url = editId ? API_URL + "/api/users/addresses/" + editId : API_URL + "/api/users/addresses";
      const method = editId ? "PATCH" : "POST";
      await fetch(url, { method, headers: { "Content-Type": "application/json", Authorization: "Bearer " + token }, body: JSON.stringify(body) });
      setShowForm(false); setEditId(null); fetchAddr(); setMsg("Address saved.");
    } catch { setMsg("Failed."); } finally { setLoading(false); }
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
          <span className="text-gray-600">{user?.username || user?.email}</span>
          <Link to="/chat" className="text-brand-600 hover:underline px-2 py-1">Chat</Link>
          <button onClick={logout} className="text-red-600 hover:underline">Logout</button>
        </div>
      </header>
      <div className="max-w-3xl mx-auto px-4 py-8">
        <h1 className="text-2xl font-bold text-gray-900 mb-6">👤 My Profile</h1>
        <div className="flex gap-2 mb-6">
          <button onClick={() => setTab("personal")} className={"px-4 py-2 rounded-lg text-sm font-medium transition " + (tab === "personal" ? "bg-gradient-to-r from-brand-600 to-brand-700 text-white shadow-md" : "bg-white text-gray-700 border hover:bg-gray-50")}>Personal Profile</button>
          <button onClick={() => setTab("prefs")} className={"px-4 py-2 rounded-lg text-sm font-medium transition " + (tab === "prefs" ? "bg-gradient-to-r from-brand-600 to-brand-700 text-white shadow-md" : "bg-white text-gray-700 border hover:bg-gray-50")}>Preferences & Addresses</button>
        </div>
        {tab === "personal" && (
            <div className="bg-white p-6 rounded-2xl shadow-md border border-gray-100 space-y-4">
              <h2 className="font-semibold text-lg mb-2">Account Information</h2>
              <div><label className="block text-sm font-medium text-gray-700 mb-1">Username</label><input type="text" value={user?.username || ""} disabled className="w-full px-4 py-3 border border-gray-200 rounded-xl bg-gray-50" /></div>
              <div><label className="block text-sm font-medium text-gray-700 mb-1">Email</label><input type="email" value={user?.email || ""} disabled className="w-full px-4 py-3 border border-gray-200 rounded-xl bg-gray-50" /></div>
              <p className="text-xs text-gray-500">Personal details are managed by your account.</p>
            </div>
        )}
        {tab === "prefs" && (
          <div className="space-y-6">
            <div className="bg-white p-6 rounded-xl shadow">
              <h2 className="font-semibold text-lg mb-4">Diet & Preferences</h2>
              <form onSubmit={saveProfile} className="space-y-3">
                <div><label className="block text-sm font-medium text-gray-700 mb-1">Diet</label><select value={profile.diet || ""} onChange={e => setProfile({...profile, diet: e.target.value})} className="w-full px-4 py-3 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-500"><option value="">Select diet</option><option value="veg">Vegetarian</option><option value="jain">Jain</option><option value="eggetarian">Eggetarian</option><option value="nonveg">Non-vegetarian</option></select></div>
                <div><label className="block text-sm font-medium text-gray-700 mb-1">Allergens (comma-separated)</label><input type="text" value={Array.isArray(profile.allergens) ? profile.allergens.join(", ") : profile.allergens || ""} onChange={e => setProfile({...profile, allergens: e.target.value})} placeholder="e.g. peanut, dairy, gluten" className="w-full px-4 py-3 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-500" /></div>
                <div><label className="block text-sm font-medium text-gray-700 mb-1">Default budget (Rs)</label><input type="number" value={profile.budget || ""} onChange={e => setProfile({...profile, budget: e.target.value})} className="w-full px-4 py-3 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-500" /></div>
                <div><label className="block text-sm font-medium text-gray-700 mb-1">City</label><input type="text" value={profile.city || ""} onChange={e => setProfile({...profile, city: e.target.value})} className="w-full px-4 py-3 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-500" /></div>
                <button type="submit" disabled={loading} className="bg-gradient-to-r from-brand-600 to-brand-700 text-white px-5 py-2.5 rounded-xl hover:from-brand-700 hover:to-brand-800 disabled:opacity-50 font-medium shadow-md transition">{loading ? "Saving..." : "Save Preferences"}</button>
                {msg && <p className="text-sm text-green-600 bg-green-50 p-2 rounded-lg">{msg}</p>}
              </form>
            </div>
            <div className="bg-white p-6 rounded-xl shadow">
              <div className="flex items-center justify-between mb-4">
                <h2 className="font-semibold text-lg">Delivery Addresses</h2>
                <button onClick={openAdd} className="bg-brand-600 text-white px-3 py-1 rounded-lg text-sm hover:bg-brand-700">+ Add Address</button>
              </div>
              {showForm && (
                <form onSubmit={saveAddr} className="space-y-3 mb-6 p-4 border rounded-lg bg-gray-50">
                  <h3 className="font-medium">{editId ? "Edit Address" : "New Address"}</h3>
                  <div><label className="block text-sm font-medium text-gray-700 mb-1">Label</label><select value={f.label} onChange={e => setF({...f, label: e.target.value})} className="w-full px-3 py-2 border rounded-lg"><option value="Home">Home</option><option value="Work">Work</option><option value="Other">Other</option></select></div>
                  <div><label className="block text-sm font-medium text-gray-700 mb-1">Street Address</label><input type="text" value={f.address} onChange={e => setF({...f, address: e.target.value})} required className="w-full px-3 py-2 border rounded-lg" /></div>
                  <div><label className="block text-sm font-medium text-gray-700 mb-1">City</label><input type="text" value={f.city} onChange={e => setF({...f, city: e.target.value})} className="w-full px-3 py-2 border rounded-lg" /></div><button type="button" onClick={useCurrentLocation} disabled={gettingLocation} className="bg-brand-600 text-white px-3 py-1 rounded text-sm hover:bg-brand-700 disabled:opacity-50">{gettingLocation ? "Locating..." : "Use Current Location"}</button>
                  <div className="grid grid-cols-2 gap-3">
                    <div><label className="block text-sm font-medium text-gray-700 mb-1">Latitude</label><input type="text" value={f.latitude} onChange={e => setF({...f, latitude: e.target.value})} className="w-full px-3 py-2 border rounded-lg" /></div>
                    <div><label className="block text-sm font-medium text-gray-700 mb-1">Longitude</label><input type="text" value={f.longitude} onChange={e => setF({...f, longitude: e.target.value})} className="w-full px-3 py-2 border rounded-lg" /></div>
                  </div>
                  <div className="flex items-center gap-2"><input type="checkbox" checked={f.isDefault} onChange={e => setF({...f, isDefault: e.target.checked})} id="isDefault" /><label htmlFor="isDefault" className="text-sm">Set as default</label></div>
                  <div className="flex gap-2">
                    <button type="submit" disabled={loading} className="bg-brand-600 text-white px-4 py-2 rounded-lg hover:bg-brand-700 disabled:opacity-50">{loading ? "Saving..." : "Save Address"}</button>
                    <button type="button" onClick={() => setShowForm(false)} className="px-4 py-2 border rounded-lg hover:bg-gray-100">Cancel</button>
                  </div>
                </form>
              )}
              {addresses.length === 0 ? (
                <p className="text-sm text-gray-500">No saved addresses yet.</p>
              ) : (
                <div className="space-y-3">
                  {addresses.map((a) => (
                    <div key={a.id} className="border rounded-lg p-3 flex items-start justify-between">
                      <div>
                        <p className="font-medium">{a.label || "Home"} {a.isDefault && <span className="text-xs bg-brand-100 text-brand-700 px-2 py-0.5 rounded ml-2">Default</span>}</p>
                        <p className="text-sm text-gray-600">{a.address}</p>
                        {a.city && <p className="text-sm text-gray-500">{a.city}</p>}
                      </div>
                      <div className="flex gap-2 text-sm">
                        {!a.isDefault && <button onClick={() => setDefault(a.id)} className="text-brand-600 hover:underline">Set default</button>}
                        <button onClick={() => openEdit(a)} className="text-blue-600 hover:underline">Edit</button>
                        <button onClick={() => delAddr(a.id)} className="text-red-600 hover:underline">Delete</button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
