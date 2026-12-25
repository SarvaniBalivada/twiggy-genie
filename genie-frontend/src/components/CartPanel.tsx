export default function CartPanel({ cart }: { cart: any }) {
  return (
    <div className="p-4 flex-1 overflow-y-auto">
      <h3 className="font-semibold text-sm text-gray-700 mb-2">Your Cart</h3>
      {!cart || cart.items.length === 0 ? (
        <p className="text-xs text-gray-500">Cart is empty</p>
      ) : (
        <ul className="space-y-2">
          {cart.items.map((item: any, i: number) => (
            <li key={i} className="text-sm">
              <span className="font-medium">{item.dishName}</span>
              <span className="text-gray-500"> x{item.quantity}</span>
              <span className="text-gray-600"> — ₹{item.subtotal}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-3 pt-3 border-t">
        <p className="text-sm font-semibold">Total: ₹{cart?.total || 0}</p>
        <p className="text-xs text-gray-500">{cart?.itemCount || 0} items</p>
      </div>
    </div>
  );
}
