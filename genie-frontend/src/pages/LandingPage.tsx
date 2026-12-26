export default function LandingPage() {
  return (
    <div className="min-h-screen bg-gradient-to-br from-orange-50 via-white to-amber-50">
      {/* Hero */}
      <nav className="flex items-center justify-between px-6 py-4 max-w-6xl mx-auto">
        <span className="text-2xl font-bold text-brand-700">🍽️ Twiggy Genie</span>
      </nav>

      <section className="max-w-6xl mx-auto px-6 py-16 text-center">
        <h1 className="text-5xl md:text-6xl font-extrabold text-gray-900 mb-6 leading-tight">
          Your AI Food Companion
          <span className="block text-brand-600">Order Anything, Anytime</span>
        </h1>
        <p className="text-xl text-gray-600 mb-10 max-w-2xl mx-auto">
          Chat naturally to discover restaurants, build your cart, and place orders — with built-in allergen safety and real-time tracking.
        </p>
        <div className="flex gap-4 justify-center flex-wrap">
          <a href="/register" className="bg-brand-600 text-white px-8 py-4 rounded-full text-lg font-semibold hover:bg-brand-700 shadow-lg transition transform hover:scale-105">
            Get Started Free
          </a>
          <a href="/login" className="bg-white text-gray-800 px-8 py-4 rounded-full text-lg font-semibold border-2 border-gray-200 hover:border-brand-500 hover:text-brand-600 transition">
            I have an account
          </a>
        </div>
        <p className="mt-6 text-sm text-gray-500">
          Or click <strong>"Get Demo Eval Token"</strong> on the login page for instant access.
        </p>
      </section>

      {/* Features */}
      <section className="max-w-6xl mx-auto px-6 py-12">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
          {[
            { icon: "🔍", title: "Smart Search", desc: "Find restaurants and dishes by name, cuisine, or city across 6 major cities." },
            { icon: "🛒", title: "Cart & Orders", desc: "Add items, preview orders, and track delivery in real time with live status updates." },
            { icon: "🛡️", title: "Safety First", desc: "Automatic allergen and dietary preference checks on every order." },
            { icon: "⚡", title: "AI Powered", desc: "Natural language ordering — just tell Genie what you want." },
            { icon: "📍", title: "Address Book", desc: "Save multiple delivery addresses with one-tap location detection." },
            { icon: "📊", title: "Order History", desc: "View past orders, track status, and reorder favorites." },
          ].map((f) => (
            <div key={f.title} className="bg-white rounded-2xl p-6 shadow-md hover:shadow-xl transition-all duration-300 transform hover:-translate-y-1 border border-gray-100">
              <div className="text-4xl mb-3">{f.icon}</div>
              <h3 className="text-lg font-bold text-gray-900 mb-2">{f.title}</h3>
              <p className="text-gray-600 text-sm leading-relaxed">{f.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Footer */}
      <footer className="text-center py-8 text-gray-500 text-sm">
        <p>Twiggy Genie — AI-powered food ordering platform</p>
        <p className="mt-1">Powered by Gemini AI · Neon PostgreSQL · Render · Vercel</p>
      </footer>
    </div>
  );
}
