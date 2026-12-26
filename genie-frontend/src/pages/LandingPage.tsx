import { Link } from "react-router-dom";

export default function LandingPage() {
  return (
    <div className="min-h-screen bg-gray-50 flex flex-col items-center justify-center px-4">
      <div className="max-w-2xl text-center">
        <h1 className="text-4xl font-bold text-brand-700 mb-4">🍽️ Twiggy Genie</h1>
        <p className="text-lg text-gray-600 mb-8">
          Your AI-powered food ordering assistant. Search restaurants, browse menus, manage your cart, and place orders — all through natural conversation.
        </p>
        <div className="flex gap-4 justify-center">
          <Link to="/register" className="bg-brand-600 text-white px-6 py-3 rounded-lg hover:bg-brand-700 font-medium">
            Get Started
          </Link>
          <Link to="/login" className="bg-white text-gray-800 px-6 py-3 rounded-lg border hover:bg-gray-100 font-medium">
            Login
          </Link>
        </div>
        <div className="mt-12 grid grid-cols-1 sm:grid-cols-3 gap-6 text-left">
          <div className="bg-white p-4 rounded-lg shadow">
            <h3 className="font-semibold mb-2">🔍 Smart Search</h3>
            <p className="text-sm text-gray-600">Find restaurants and dishes by name, cuisine, or location.</p>
          </div>
          <div className="bg-white p-4 rounded-lg shadow">
            <h3 className="font-semibold mb-2">🛒 Cart & Orders</h3>
            <p className="text-sm text-gray-600">Add items, preview orders, and track delivery in real time.</p>
          </div>
          <div className="bg-white p-4 rounded-lg shadow">
            <h3 className="font-semibold mb-2">🛡️ Safety First</h3>
            <p className="text-sm text-gray-600">Allergen and dietary preference checks on every order.</p>
          </div>
        </div>
        <p className="mt-8 text-sm text-gray-500">
          Or click <strong>"Get Demo Eval Token"</strong> on the login page for instant access.
        </p>
      </div>
    </div>
  );
}
