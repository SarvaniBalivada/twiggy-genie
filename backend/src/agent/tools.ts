import { z } from "zod";
import { db } from "../config/db";
import { searchDishes, listDishes, getDish } from "../services/dishes";
import { listRestaurants, getMenu, getRestaurant, searchRestaurants } from "../services/restaurants";
import { addToCart, viewCart, updateCartItem, removeFromCart, clearCart } from "../cart/service";
import { previewOrder, placeOrder, orderHistory, getOrder, cancelOrder } from "../orders/service";

export interface ToolDef {
  name: string;
  description: string;
  parameters: any;
  execute: (userId: string, args: any) => Promise<any>;
}

// Tool definitions in OpenAI-compatible format (parameters, not inputSchema)
export const TOOL_DEFINITIONS: ToolDef[] = [
  {
    name: "search_restaurants",
    description: "Search restaurants and dishes by city, cuisine, dish name, diet, allergens, or price. Use this to find food options for the user.",
    parameters: {
      type: "object",
      properties: {
        city: { type: "string", description: "Delivery city (e.g., Hyderabad, Mumbai)" },
        dish: { type: "string", description: "Dish name to search for (e.g., biryani, dosa, pizza)" },
        cuisine: { type: "string", description: "Cuisine type (e.g., Indian, Chinese, Italian)" },
        diet: { type: "string", description: "Dietary preference: veg, nonveg, eggetarian, jain" },
        allergens: { type: "array", items: { type: "string" }, description: "Allergens to avoid (e.g., peanut, gluten, dairy)" },
        maxPrice: { type: "number", description: "Maximum price per dish in rupees" },
        limit: { type: "number", description: "Maximum number of results (default 10)", default: 10 },
      },
      required: [],
    },
    execute: async (userId, args) => {
      const profile = await db.userProfile.findUnique({ where: { userId } });
      const diet = args.diet || profile?.diet || null;
      const allergens = args.allergens || (Array.isArray(profile?.allergens) ? profile.allergens : []);
      const city = args.city || profile?.city || undefined;

      const result = await searchDishes(args.dish || "", {
        city,
        diet,
        allergens: allergens.length > 0 ? allergens : undefined,
        maxPrice: args.maxPrice,
        limit: args.limit || 10,
      });

      return {
        dishes: result.dishes.map((d) => ({
          id: d.id,
          name: d.name,
          restaurantName: d.restaurantName,
          restaurantCity: d.restaurantCity,
          price: d.price,
          vegType: d.vegType,
          spiceLevel: d.spiceLevel,
          allergens: d.allergens,
          prepMinutes: d.prepMinutes,
          rating: d.rating,
        })),
        total: result.total,
        city,
        diet,
        allergens,
      };
    },
  },
  {
    name: "get_menu",
    description: "Get the full menu for a specific restaurant, optionally filtered by diet and allergens.",
    parameters: {
      type: "object",
      properties: {
        restaurantId: { type: "string", description: "Restaurant ID" },
        diet: { type: "string", description: "Dietary preference: veg, nonveg, eggetarian, jain" },
        allergens: { type: "array", items: { type: "string" }, description: "Allergens to avoid" },
      },
      required: ["restaurantId"],
    },
    execute: async (userId, args) => {
      const profile = await db.userProfile.findUnique({ where: { userId } });
      const diet = args.diet || profile?.diet || null;
      const allergens = args.allergens || (Array.isArray(profile?.allergens) ? profile.allergens : []);

      const result = await getMenu(args.restaurantId, { diet, allergens });
      if (!result) return { error: "Restaurant not found" };

      return {
        restaurant: { id: result.restaurant.id, name: result.restaurant.name, city: result.restaurant.city, cuisine: result.restaurant.cuisine, rating: result.restaurant.rating, isOpen: result.restaurant.isOpen },
        dishes: result.dishes.map((d: any) => ({
          id: d.id,
          name: d.name,
          vegType: d.vegType,
          spiceLevel: d.spiceLevel,
          allergens: d.allergens,
          price: d.price,
          prepMinutes: d.prepMinutes,
          rating: d.rating,
          allowed: d.allowed,
          restrictionReason: d.restrictionReason,
        })),
      };
    },
  },
  {
    name: "add_to_cart",
    description: "Add a dish to the user's cart. Respects dietary restrictions and allergens.",
    parameters: {
      type: "object",
      properties: {
        dishId: { type: "string", description: "Dish ID to add" },
        quantity: { type: "number", description: "Quantity to add (default 1)", default: 1 },
      },
      required: ["dishId"],
    },
    execute: async (userId, args) => {
      return addToCart(userId, { dishId: args.dishId, quantity: args.quantity || 1 });
    },
  },
  {
    name: "view_cart",
    description: "View the user's current cart contents.",
    parameters: {
      type: "object",
      properties: {},
      required: [],
    },
    execute: async (userId) => {
      return viewCart(userId);
    },
  },
  {
    name: "remove_from_cart",
    description: "Remove a dish from the user's cart.",
    parameters: {
      type: "object",
      properties: {
        dishId: { type: "string", description: "Dish ID to remove" },
      },
      required: ["dishId"],
    },
    execute: async (userId, args) => {
      return removeFromCart(userId, args.dishId);
    },
  },
  {
    name: "update_cart_quantity",
    description: "Update the quantity of a dish in the cart. Use quantity 0 to remove.",
    parameters: {
      type: "object",
      properties: {
        dishId: { type: "string", description: "Dish ID" },
        quantity: { type: "number", description: "New quantity" },
      },
      required: ["dishId", "quantity"],
    },
    execute: async (userId, args) => {
      return updateCartItem(userId, args.dishId, args.quantity);
    },
  },
  {
    name: "clear_cart",
    description: "Clear all items from the user's cart.",
    parameters: {
      type: "object",
      properties: {},
      required: [],
    },
    execute: async (userId) => {
      return clearCart(userId);
    },
  },
  {
    name: "preview_order",
    description: "Preview the current cart as an order with total, ETA, and confirmation ID. Required before placing an order.",
    parameters: {
      type: "object",
      properties: {
        budget: { type: "number", description: "Optional per-request budget cap in rupees" },
      },
      required: [],
    },
    execute: async (userId, args) => {
      return previewOrder(userId, { budget: args.budget });
    },
  },
  {
    name: "place_order",
    description: "Place an order using a confirmation ID from preview_order. Requires highValueConfirmed=true for orders over ₹2000.",
    parameters: {
      type: "object",
      properties: {
        confirmationId: { type: "string", description: "Confirmation ID from preview_order" },
        highValueConfirmed: { type: "boolean", description: "Set true if the user explicitly confirms a high-value order" },
        budget: { type: "number", description: "Optional per-request budget cap" },
      },
      required: ["confirmationId"],
    },
    execute: async (userId, args) => {
      return placeOrder(userId, args.confirmationId, {
        highValueConfirmed: args.highValueConfirmed,
        budget: args.budget,
      });
    },
  },
  {
    name: "track_order",
    description: "Get the status of an order by ID.",
    parameters: {
      type: "object",
      properties: {
        orderId: { type: "string", description: "Order ID to track" },
      },
      required: ["orderId"],
    },
    execute: async (userId, args) => {
      const order = await getOrder(args.orderId, userId);
      if (!order) return { error: "Order not found" };
      return { order };
    },
  },
  {
    name: "cancel_order",
    description: "Cancel an order by ID.",
    parameters: {
      type: "object",
      properties: {
        orderId: { type: "string", description: "Order ID to cancel" },
      },
      required: ["orderId"],
    },
    execute: async (userId, args) => {
      return cancelOrder(args.orderId, userId);
    },
  },
  {
    name: "list_orders",
    description: "List the user's past orders with status and totals.",
    parameters: {
      type: "object",
      properties: {},
      required: [],
    },
    execute: async (userId) => {
      return orderHistory(userId);
    },
  },
  {
    name: "list_addresses",
    description: "List the user's saved delivery addresses.",
    parameters: {
      type: "object",
      properties: {},
      required: [],
    },
    execute: async (userId) => {
      const addresses = await db.deliveryAddress.findMany({
        where: { userId },
        orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
      });
      return { addresses };
    },
  },
  {
    name: "get_default_address",
    description: "Get the user's default delivery address.",
    parameters: {
      type: "object",
      properties: {},
      required: [],
    },
    execute: async (userId) => {
      const addr = await db.deliveryAddress.findFirst({
        where: { userId, isDefault: true },
      });
      if (!addr) {
        const addresses = await db.deliveryAddress.findMany({
          where: { userId },
          orderBy: [{ createdAt: "desc" }],
          take: 1,
        });
        return { address: addresses[0] || null, message: "No default address set. Use list_addresses to see all saved addresses." };
      }
      return { address: addr };
    },
  },
];

// Map tool name to tool definition for quick lookup
export const TOOL_MAP = new Map(TOOL_DEFINITIONS.map((t) => [t.name, t]));

// OpenAI-compatible tool schemas for the LLM API
export const TOOL_SCHEMAS = TOOL_DEFINITIONS.map((t) => ({
  type: "function" as const,
  function: {
    name: t.name,
    description: t.description,
    parameters: t.parameters,
  },
}));
