export default function CartPanel({ cart, onPlaceOrder, onQuantityChange }: { cart: any; onPlaceOrder?: () => void; onQuantityChange?: (dishId: string, quantity: number) => void }) {
  return (
    <div className="p-4 flex-1 overflow-y-auto flex flex-col">
      {!cart || cart.items.length === 0 ? (
        <div className="text-center py-8 flex flex-col items-center">
          <p className="text-4xl mb-2">🛒</p>
          <p className="text-sm text-gray-500">Cart is empty</p>
          <p className="text-xs text-gray-400 mt-1">Add items to get started</p>
        </div>
      ) : (
        <>
          <ul className="space-y-3 flex-1 overflow-y-auto">
            {cart.items.map((item: any) => (
              <li key={item.dishId} className="bg-gray-50 rounded-xl p-3 border border-gray-100">
                <div className="flex justify-between items-start">
                  <div>
                    <p className="font-medium text-gray-900 text-sm">{item.dishName}</p>
                    <p className="text-xs text-gray-500">{item.restaurantName}</p>
                  </div>
                  <div className="text-right">
                    <span className="text-sm font-bold text-brand-700">₹{item.subtotal}</span>
                    {item.rating != null && <span className="text-xs text-gray-400 block">⭐ {item.rating}</span>}
                  </div>
                </div>
                <div className="mt-2 flex items-center gap-2 text-sm">
                  <button
                    onClick={() => onQuantityChange?.(item.dishId, item.quantity - 1)}
                    disabled={item.quantity <= 1}
                    className="w-7 h-7 rounded border border-gray-300 flex items-center justify-center hover:bg-gray-100 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    −
                  </button>
                  <span className="w-8 text-center font-medium">{item.quantity}</span>
                  <button
                    onClick={() => onQuantityChange?.(item.dishId, item.quantity + 1)}
                    className="w-7 h-7 rounded border border-gray-300 flex items-center justify-center hover:bg-gray-100"
                  >
                    +
                  </button>
                </div>
              </li>
            ))}
          </ul>
          <div className="mt-4 pt-4 border-t border-gray-200 flex flex-col gap-2">
            <div className="flex justify-between items-center">
              <p className="text-sm font-semibold text-gray-700">Total</p>
              <p className="text-lg font-bold text-brand-700">₹{cart.total || 0}</p>
            </div>
            <p className="text-xs text-gray-500">{cart.itemCount || 0} items</p>
            {onPlaceOrder && (
              <button
                onClick={onPlaceOrder}
                className="w-full bg-brand-600 text-white py-2.5 rounded-lg font-medium hover:bg-brand-700 shadow-sm transition"
              >
                Place Order
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
