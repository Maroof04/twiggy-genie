export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";

export interface UserProfile {
  diet: Diet;
  allergens: string[];
  city: string;
  budget: number | null;
}

export interface UserInfo {
  id: string;
  name: string;
  email: string;
  role: "user" | "eval";
}

export interface CartItem {
  dishId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  vegType: string;
  jainFriendly: boolean;
  allergens: string[];
  prepMinutes: number;
}

export interface EtaInfo {
  etaAvailable: boolean;
  etaMinutes: number | null;
  prepMinutes: number | null;
  travelMinutes: number | null;
  distanceKm: number | null;
  message: string | null;
}

export interface CartState {
  cartId: string;
  version: number;
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    isOpen: boolean;
  } | null;
  items: CartItem[];
  totalAmount: number;
  budgetLimit: number | null;
  requiresHighValueAck: boolean;
  eta: EtaInfo | null;
  warnings: string[];
}

export interface OrderPreview {
  confirmationId: string;
  expiresAt: string;
  restaurant: { id: string; name: string; city: string };
  deliveryCity: string;
  items: Array<{
    dishId: string;
    name: string;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
  }>;
  totalAmount: number;
  budgetLimit: number | null;
  requiresHighValueAck: boolean;
  highValueAckMessage: string | null;
  eta: EtaInfo;
  warnings: string[];
}

export interface ToolTraceEntry {
  id: string;
  toolName: string;
  args: Record<string, unknown>;
  isError: boolean;
  latencyMs: number;
  result: unknown;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  toolTraces?: ToolTraceEntry[];
  latencyMs?: number;
  isError?: boolean;
}

export interface GenieChatResponse {
  reply: string;
  toolTraces: ToolTraceEntry[];
  pendingConfirmation: OrderPreview | null;
  cart: CartState | null;
  latencyMs: number;
  usage: {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
  };
  model: string;
}
