import { useState, useEffect } from "react";
import { useAuth } from "../context/AuthContext";
import { Link, useNavigate, useParams } from "react-router-dom";

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:4000";

export default function AddressPage() {
  const { token, logout } = useAuth();
  const { id } = useParams<{ id?: string }>();
  const navigate = useNavigate();
  const [mode, setMode] = useState<"add" | "edit">("add");
  const [address, setAddress] = useState<any>({
    label: "Home",
    address: "",
    city: "",
    latitude: "",
    longitude: "",
    isDefault: false,
  });
  const [addresses, setAddresses] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    setMode(id ? "edit" : "add");
    if (id) fetchAddress(id);
    fetchAddresses();
  }, [id]);

  async function fetchAddresses() {
    if (!token) return;
    try {
      const res = await fetch(`${API_URL}/api/users/addresses`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      setAddresses(data.addresses || []);
    } catch {}
  }

  async function fetchAddress(id: string) {
    try {
      const res = await fetch(`${API_URL}/api/users/addresses/${id}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      const a = data.address;
      setAddress({ label: a.label || "Home", address: a.address || "", city: a.city || "", latitude: a.latitude ?? "", longitude: a.longitude ?? "", isDefault: !!a.isDefault });
    } catch {}
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setMsg("");
    try {
      const body: any = {
        label: address.label || "Home",
        address: address.address,
        city: address.city || undefined,
        latitude: address.latitude ? Number(address.latitude) : undefined,
        longitude: address.longitude ? Number(address.longitude) : undefined,
        isDefault: address.isDefault,
      };
      if (id) {
        await fetch(`${API_URL}/api/users/addresses/${id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify(body),
        });
      } else {
        await fetch(`${API_URL}/api/users/addresses`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify(body),
        });
      }
      fetchAddresses();
      navigate("/profile");
      setMsg("Address saved.");
    } catch (e: any) {
      setMsg(e?.response?.data?.error || "Save failed");
    } finally {
      setLoading(false);
    }
  }

  async function handleDelete(id: string) {
    if (!token || !confirm("Delete this address?")) return;
    try {
      await fetch(`${API_URL}/api/users/addresses/${id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      fetchAddresses();
      navigate("/profile");
    } catch {}
  }

  return (
    <div className="min-h-screen bg-gray-100 py-8">
      <div className="max-w-lg mx-auto px-4">
        <div className="flex items-center gap-2 mb-6">
          <Link to="/profile" className="text-brand-600 hover:underline">← Back to profile</Link>
          <h1 className="text-2xl font-bold text-brand-700">{id ? "Edit Address" : "New Address"}</h1>
        </div>

        <div className="bg-white p-6 rounded-xl shadow">
          <form onSubmit={handleSave} className="space-y-3">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Label</label>
              <input
                type="text"
                value={address.label}
                onChange={(e) => setAddress({ ...address, label: e.target.value })}
                placeholder="Home / Office"
                className="w-full px-3 py-2 border rounded-lg"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Street address *</label>
              <input
                type="text"
                value={address.address}
                onChange={(e) => setAddress({ ...address, address: e.target.value })}
                placeholder="123 MG Road"
                className="w-full px-3 py-2 border rounded-lg"
                required
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">City</label>
              <input
                type="text"
                value={address.city}
                onChange={(e) => setAddress({ ...address, city: e.target.value })}
                placeholder="Bengaluru"
                className="w-full px-3 py-2 border rounded-lg"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Latitude</label>
                <input
                  type="number"
                  step="any"
                  value={address.latitude}
                  onChange={(e) => setAddress({ ...address, latitude: e.target.value })}
                  placeholder="13.0422"
                  className="w-full px-3 py-2 border rounded-lg"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Longitude</label>
                <input
                  type="number"
                  step="any"
                  value={address.longitude}
                  onChange={(e) => setAddress({ ...address, longitude: e.target.value })}
                  placeholder="77.6136"
                  className="w-full px-3 py-2 border rounded-lg"
                />
              </div>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={!!address.isDefault}
                onChange={(e) => setAddress({ ...address, isDefault: e.target.checked })}
              />
              <label className="text-sm text-gray-700">Set as default address</label>
            </div>
            {msg && <p className={msg.startsWith("Address") ? "text-green-600" : "text-red-600"}>{msg}</p>}
            <button
              type="submit"
              disabled={loading}
              className="w-full bg-brand-600 text-white py-2 rounded-lg hover:bg-brand-700 disabled:opacity-50"
            >
              {loading ? "Saving..." : id ? "Update Address" : "Add Address"}
            </button>
          </form>
        </div>

        {id && (
          <div className="mt-6">
            <button onClick={() => handleDelete(id)} className="text-red-600 hover:underline">Delete address</button>
          </div>
        )}

        <div className="mt-6">
          <Link to="/profile" className="text-brand-600 hover:underline">Back to profile</Link>
          &nbsp;|&nbsp;
          <button onClick={logout} className="text-red-600 hover:underline">Logout</button>
        </div>
      </div>
    </div>
  );
}
