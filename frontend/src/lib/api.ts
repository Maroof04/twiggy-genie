import type {
  CartState,
  Diet,
  GenieChatResponse,
  OrderPreview,
  UserInfo,
  UserProfile,
} from "./types";

const API_BASE =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "") ?? "http://localhost:4000";

export class ApiError extends Error {
  public readonly code: string;
  public readonly status: number;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function apiFetch<T>(
  path: string,
  options: RequestInit & { token?: string | null } = {},
): Promise<T> {
  const { token, headers, ...rest } = options;
  const res = await fetch(`${API_BASE}${path}`, {
    ...rest,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(headers ?? {}),
    },
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = (data as { error?: { code?: string; message?: string } }).error;
    throw new ApiError(
      res.status,
      err?.code ?? "REQUEST_FAILED",
      err?.message ?? `Request failed (${res.status})`,
    );
  }
  return data as T;
}

export function registerAccount(payload: {
  name: string;
  email: string;
  password: string;
  diet: Diet;
  allergens: string[];
  city: string;
  budget: number | null;
}) {
  return apiFetch<{ token: string; user: UserInfo; profile: UserProfile }>(
    "/api/auth/register",
    { method: "POST", body: JSON.stringify(payload) },
  );
}

export function loginAccount(payload: { email: string; password: string }) {
  return apiFetch<{ token: string; user: UserInfo; profile: UserProfile }>(
    "/api/auth/login",
    { method: "POST", body: JSON.stringify(payload) },
  );
}

export function fetchMe(token: string) {
  return apiFetch<{ user: UserInfo; profile: UserProfile }>("/api/auth/me", {
    method: "GET",
    token,
  });
}

export function fetchCart(token: string) {
  return apiFetch<{ cart: CartState }>("/api/cart", { method: "GET", token });
}

export function clearCartApi(token: string) {
  return apiFetch<{ cart: CartState }>("/api/cart", { method: "DELETE", token });
}

export function sendGenieMessage(
  token: string,
  payload: {
    message: string;
    history: Array<{ role: "user" | "assistant"; content: string }>;
  },
) {
  return apiFetch<GenieChatResponse>("/api/agent/chat", {
    method: "POST",
    token,
    body: JSON.stringify(payload),
  });
}

export function previewOrderApi(token: string) {
  return apiFetch<{ preview: OrderPreview }>("/api/orders/preview", {
    method: "POST",
    token,
  });
}

export function acknowledgeHighValueApi(
  token: string,
  confirmationId: string,
  acknowledgedAmount: number,
) {
  return apiFetch<{ acknowledgement: { confirmationId: string } }>(
    `/api/orders/confirmations/${encodeURIComponent(confirmationId)}/acknowledge`,
    {
      method: "POST",
      token,
      body: JSON.stringify({ acknowledgedAmount, confirmed: true }),
    },
  );
}

export function placeOrderApi(token: string, confirmationId: string) {
  return apiFetch<{
    order: {
      id: string;
      orderCode: string;
      status: string;
      totalAmount: number;
      deliveryCity: string;
    };
  }>("/api/orders", {
    method: "POST",
    token,
    body: JSON.stringify({ confirmationId }),
  });
}
