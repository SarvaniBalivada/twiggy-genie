import { z } from "zod";
import { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { commerceClient, setAuthToken } from "./apiClient";
import { MCPUser } from "../auth/middleware";

function result(data: unknown): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
}

function error(message: string): CallToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify({ error: message }, null, 2) }],
    isError: true,
  };
}

const searchRestaurantsInput = z.object({
  city: z.string().optional(),
  cuisine: z.string().optional(),
  minRating: z.number().optional(),
  maxPriceBand: z.number().optional(),
  vegetarian: z.boolean().optional(),
  // Dish discovery: when set, searches dishes by name across restaurants instead of restaurants.
  dish: z.string().optional(),
  diet: z.string().optional(),
  allergens: z.array(z.string()).optional(),
  maxPrice: z.number().optional(),
  spiceLevel: z.number().min(0).max(5).optional(),
  page: z.number().optional(),
  limit: z.number().optional(),
});

const getMenuInput = z.object({
  restaurantId: z.string(),
  diet: z.string().optional(),
  allergens: z.array(z.string()).optional(),
});

const addToCartInput = z.object({
  dishId: z.string(),
  quantity: z.number().int().positive().optional(),
});

const viewCartInput = z.object({});

const removeFromCartInput = z.object({
  dishId: z.string(),
});

const updateCartQuantityInput = z.object({
  dishId: z.string(),
  quantity: z.number().int().nonnegative(),
});

const clearCartInput = z.object({});

const previewOrderInput = z.object({
  budget: z.number().int().nonnegative().optional(),
});

const placeOrderInput = z.object({
  confirmationId: z.string(),
  highValueConfirmed: z.boolean().optional(),
  budget: z.number().int().nonnegative().optional(),
});

const trackOrderInput = z.object({
  orderId: z.string(),
});

const cancelOrderInput = z.object({
  orderId: z.string(),
});

const listOrdersInput = z.object({});
const listAddressesInput = z.object({});
const getDefaultAddressInput = z.object({});

export interface MCPTools {
  search_restaurants: {
    input: z.infer<typeof searchRestaurantsInput>;
    handler: (user: MCPUser, args: z.infer<typeof searchRestaurantsInput>) => Promise<CallToolResult>;
  };
  get_menu: {
    input: z.infer<typeof getMenuInput>;
    handler: (user: MCPUser, args: z.infer<typeof getMenuInput>) => Promise<CallToolResult>;
  };
  add_to_cart: {
    input: z.infer<typeof addToCartInput>;
    handler: (user: MCPUser, args: z.infer<typeof addToCartInput>) => Promise<CallToolResult>;
  };
  view_cart: {
    input: z.infer<typeof viewCartInput>;
    handler: (user: MCPUser, args: z.infer<typeof viewCartInput>) => Promise<CallToolResult>;
  };
  remove_from_cart: {
    input: z.infer<typeof removeFromCartInput>;
    handler: (user: MCPUser, args: z.infer<typeof removeFromCartInput>) => Promise<CallToolResult>;
  };
  update_cart_quantity: {
    input: z.infer<typeof updateCartQuantityInput>;
    handler: (user: MCPUser, args: z.infer<typeof updateCartQuantityInput>) => Promise<CallToolResult>;
  };
  clear_cart: {
    input: z.infer<typeof clearCartInput>;
    handler: (user: MCPUser, args: z.infer<typeof clearCartInput>) => Promise<CallToolResult>;
  };
  preview_order: {
    input: z.infer<typeof previewOrderInput>;
    handler: (user: MCPUser, args: z.infer<typeof previewOrderInput>) => Promise<CallToolResult>;
  };
  place_order: {
    input: z.infer<typeof placeOrderInput>;
    handler: (user: MCPUser, args: z.infer<typeof placeOrderInput>) => Promise<CallToolResult>;
  };
  track_order: {
    input: z.infer<typeof trackOrderInput>;
    handler: (user: MCPUser, args: z.infer<typeof trackOrderInput>) => Promise<CallToolResult>;
  };
  cancel_order: {
    input: z.infer<typeof cancelOrderInput>;
    handler: (user: MCPUser, args: z.infer<typeof cancelOrderInput>) => Promise<CallToolResult>;
  };
list_orders: {
    input: z.infer<typeof listOrdersInput>;
    handler: (user: MCPUser, args: z.infer<typeof listOrdersInput>) => Promise<CallToolResult>;
  };
  list_addresses: {
    input: z.infer<typeof listAddressesInput>;
    handler: (user: MCPUser, args: z.infer<typeof listAddressesInput>) => Promise<CallToolResult>;
  };
  get_default_address: {
    input: z.infer<typeof getDefaultAddressInput>;
    handler: (user: MCPUser, args: z.infer<typeof getDefaultAddressInput>) => Promise<CallToolResult>;
  };
};
export const toolHandlers: Partial<Record<keyof MCPTools, (user: MCPUser, args: any) => Promise<CallToolResult>>> = {
  async search_restaurants(user, args) {
    const parsed = searchRestaurantsInput.safeParse(args);
    if (!parsed.success) {
      return error("Invalid arguments: " + parsed.error.message);
    }
    try {
      const data = parsed.data;
      // Dish discovery path: search dishes by name across restaurants.
      if (data.dish) {
        const params: any = { q: data.dish, page: data.page ?? 1, limit: data.limit ?? 20 };
        if (data.city) params.city = data.city;
        if (data.diet) params.diet = data.diet;
        if (data.allergens && data.allergens.length) params.allergens = data.allergens.join(",");
        if (data.maxPrice != null) params.maxPrice = data.maxPrice;
        if (data.spiceLevel != null) params.spiceLevel = data.spiceLevel;
        const resp = await commerceClient.get("/api/dishes/search", { params });
        return result({ ...resp.data, dishSearch: true, query: data.dish });
      }
      const params: any = {};
      if (data.city) params.city = data.city;
      if (data.cuisine) params.cuisine = data.cuisine;
      if (data.minRating != null) params.minRating = data.minRating;
      if (data.maxPriceBand != null) params.maxPriceBand = data.maxPriceBand;
      if (data.vegetarian != null) params.vegetarian = data.vegetarian;
      if (data.page != null) params.page = data.page;
      if (data.limit != null) params.limit = data.limit;
      const resp = await commerceClient.get("/api/restaurants", { params });
      return result(resp.data);
    } catch (err: any) {
      return error(err.response?.data?.error || err.message || "Failed to search restaurants");
    }
  },

  async get_menu(user, args) {
    const parsed = getMenuInput.safeParse(args);
    if (!parsed.success) {
      return error("Invalid arguments: " + parsed.error.message);
    }
    try {
      const params: any = {};
      if (parsed.data.diet) params.diet = parsed.data.diet;
      if (parsed.data.allergens) params.allergens = parsed.data.allergens;
      const resp = await commerceClient.get(`/api/restaurants/${parsed.data.restaurantId}/menu`, { params });
      return result(resp.data);
    } catch (err: any) {
      return error(err.response?.data?.error || err.message || "Failed to get menu");
    }
  },

  async add_to_cart(user, args) {
    const parsed = addToCartInput.safeParse(args);
    if (!parsed.success) {
      return error("Invalid arguments: " + parsed.error.message);
    }
    try {
      const resp = await commerceClient.post("/api/cart/", {
        dishId: parsed.data.dishId,
        quantity: parsed.data.quantity ?? 1,
      });
      return result(resp.data);
    } catch (err: any) {
      return error(err.response?.data?.error || err.message || "Failed to add to cart");
    }
  },

  async view_cart(user, args) {
    try {
      const resp = await commerceClient.get("/api/cart/");
      return result(resp.data);
    } catch (err: any) {
      return error(err.response?.data?.error || err.message || "Failed to view cart");
    }
  },

  async remove_from_cart(user, args) {
    const parsed = removeFromCartInput.safeParse(args);
    if (!parsed.success) {
      return error("Invalid arguments: " + parsed.error.message);
    }
    try {
      const resp = await commerceClient.delete(`/api/cart/${parsed.data.dishId}`);
      return result(resp.data);
    } catch (err: any) {
      return error(err.response?.data?.error || err.message || "Failed to remove from cart");
    }
  },

  async update_cart_quantity(user, args) {
    const parsed = updateCartQuantityInput.safeParse(args);
    if (!parsed.success) {
      return error("Invalid arguments: " + parsed.error.message);
    }
    try {
      const resp = await commerceClient.patch(`/api/cart/${parsed.data.dishId}`, {
        quantity: parsed.data.quantity,
      });
      return result(resp.data);
    } catch (err: any) {
      return error(err.response?.data?.error || err.message || "Failed to update cart quantity");
    }
  },

  async clear_cart(user, args) {
    const parsed = clearCartInput.safeParse(args);
    if (!parsed.success) {
      return error("Invalid arguments: " + parsed.error.message);
    }
    try {
      const resp = await commerceClient.delete("/api/cart/");
      return result(resp.data);
    } catch (err: any) {
      return error(err.response?.data?.error || err.message || "Failed to clear cart");
    }
  },

  async preview_order(user, args) {
    try {
      const resp = await commerceClient.post("/api/orders/preview", args.budget != null ? { budget: args.budget } : {});
      return result(resp.data);
    } catch (err: any) {
      return error(err.response?.data?.error || err.message || "Failed to preview order");
    }
  },

  async place_order(user, args) {
    const parsed = placeOrderInput.safeParse(args);
    if (!parsed.success) {
      return error("Invalid arguments: " + parsed.error.message);
    }
    try {
      const resp = await commerceClient.post("/api/orders/place", {
        confirmationId: parsed.data.confirmationId,
        highValueConfirmed: parsed.data.highValueConfirmed,
        ...(parsed.data.budget != null ? { budget: parsed.data.budget } : {}),
      });
      return result(resp.data);
    } catch (err: any) {
      return error(err.response?.data?.error || err.message || "Failed to place order");
    }
  },

  async track_order(user, args) {
    const parsed = trackOrderInput.safeParse(args);
    if (!parsed.success) {
      return error("Invalid arguments: " + parsed.error.message);
    }
    try {
      const resp = await commerceClient.get(`/api/orders/${parsed.data.orderId}`);
      return result(resp.data);
    } catch (err: any) {
      return error(err.response?.data?.error || err.message || "Failed to track order");
    }
  },

  async list_orders(user, args) {
    try {
      const resp = await commerceClient.get("/api/orders/history");
      const orders = (resp.data?.orders ?? resp.data ?? []) as any[];
      return result(
        orders.map((o) => ({
          id: o.id,
          status: o.status,
          totalAmount: o.totalAmount,
          deliveryETA: o.deliveryETA,
          placedAt: o.placedAt,
          itemCount: o.items?.length ?? 0,
          restaurants: [...new Set((o.items ?? []).map((i: any) => i.restaurantName || i.restaurantId).filter(Boolean))],
        }))
      );
    } catch (err: any) {
      return error(err.response?.data?.error || err.message || "Failed to list orders");
    }
  },

  async cancel_order(user, args) {
    const parsed = cancelOrderInput.safeParse(args);
    if (!parsed.success) {
      return error("Invalid arguments: " + parsed.error.message);
    }
    try {
      const resp = await commerceClient.post(`/api/orders/${parsed.data.orderId}/cancel`);
      return result(resp.data);
    } catch (err: any) {
      return error(err.response?.data?.error || err.message || "Failed to cancel order");
    }
  },
  async list_addresses(user, args) {
    const parsed = listAddressesInput.safeParse(args);
    if (!parsed.success) {
      return error("Invalid arguments: " + parsed.error.message);
    }
    try {
      const resp = await commerceClient.get("/api/users/addresses");
      const addresses = resp.data?.addresses ?? resp.data ?? [];
      return result(addresses);
    } catch (err: any) {
      return error(err.response?.data?.error || err.message || "Failed to list addresses");
    }
  },
  async get_default_address(user, args) {
    const parsed = getDefaultAddressInput.safeParse(args);
    if (!parsed.success) {
      return error("Invalid arguments: " + parsed.error.message);
    }
    try {
      const resp = await commerceClient.get("/api/users/addresses");
      const addresses = resp.data?.addresses ?? resp.data ?? [];
      const def = addresses.find((a: any) => a.isDefault) ?? addresses[0] ?? null;
      return result(def);
    } catch (err: any) {
      return error(err.response?.data?.error || err.message || "Failed to get default address");
    }
  },
};

