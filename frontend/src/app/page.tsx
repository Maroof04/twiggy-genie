"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { AuthCard } from "@/components/AuthCard";
import { CartSidebar } from "@/components/CartSidebar";
import { OrderConfirmModal } from "@/components/OrderConfirmModal";
import { ToolTrace } from "@/components/ToolTrace";
import {
  acknowledgeHighValueApi,
  clearCartApi,
  fetchCart,
  fetchMe,
  placeOrderApi,
  previewOrderApi,
  sendGenieMessage,
} from "@/lib/api";
import type {
  CartState,
  ChatMessage,
  OrderPreview,
  UserInfo,
  UserProfile,
} from "@/lib/types";

const TOKEN_STORAGE_KEY = "twiggy_genie_token";

const WELCOME_MESSAGE: ChatMessage = {
  id: "welcome",
  role: "assistant",
  content:
    "Hi! I'm Genie, your Twiggy food-ordering assistant. Tell me what you're craving, and I'll search restaurants, check your diet & allergen profile, manage your cart, and preview your order before placing anything.",
};

export default function HomePage() {
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<UserInfo | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [messages, setMessages] = useState<ChatMessage[]>([WELCOME_MESSAGE]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [cart, setCart] = useState<CartState | null>(null);
  const [cartBusy, setCartBusy] = useState(false);
  const [preview, setPreview] = useState<OrderPreview | null>(null);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);

  const endRef = useRef<HTMLDivElement | null>(null);

  const loadSession = useCallback(async (tok: string) => {
    const me = await fetchMe(tok);
    const cartRes = await fetchCart(tok);
    setToken(tok);
    setUser(me.user);
    setProfile(me.profile);
    setCart(cartRes.cart);
  }, []);

  useEffect(() => {
    const saved = window.sessionStorage.getItem(TOKEN_STORAGE_KEY);
    if (!saved) {
      setAuthReady(true);
      return;
    }
    loadSession(saved)
      .catch(() => {
        window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
      })
      .finally(() => setAuthReady(true));
  }, [loadSession]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, sending]);

  const handleAuthenticated = async (
    newToken: string,
    newUser: UserInfo,
    newProfile: UserProfile,
  ) => {
    window.sessionStorage.setItem(TOKEN_STORAGE_KEY, newToken);
    setToken(newToken);
    setUser(newUser);
    setProfile(newProfile);
    setMessages([WELCOME_MESSAGE]);
    setPreview(null);
    setChatError(null);
    try {
      const cartRes = await fetchCart(newToken);
      setCart(cartRes.cart);
    } catch {
      setCart(null);
    }
  };

  const handleLogout = () => {
    window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    setToken(null);
    setUser(null);
    setProfile(null);
    setCart(null);
    setPreview(null);
    setMessages([WELCOME_MESSAGE]);
    setChatError(null);
  };

  const handleNewConversation = () => {
    setMessages([WELCOME_MESSAGE]);
    setPreview(null);
    setChatError(null);
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !input.trim() || sending) return;

    const text = input.trim();
    setInput("");
    setChatError(null);

    const history = messages
      .filter((m) => m.id !== "welcome" && !m.isError)
      .slice(-12)
      .map((m) => ({ role: m.role, content: m.content }));

    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: "user",
      content: text,
    };
    setMessages((prev) => [...prev, userMsg]);
    setSending(true);

    try {
      const res = await sendGenieMessage(token, { message: text, history });
      const assistantMsg: ChatMessage = {
        id: `a_${Date.now()}`,
        role: "assistant",
        content: res.reply,
        toolTraces: res.toolTraces,
        latencyMs: res.latencyMs,
      };
      setMessages((prev) => [...prev, assistantMsg]);
      if (res.cart) setCart(res.cart);
      if (res.pendingConfirmation) setPreview(res.pendingConfirmation);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to reach Genie.";
      setChatError(message);
      setMessages((prev) => [
        ...prev,
        {
          id: `e_${Date.now()}`,
          role: "assistant",
          content: message,
          isError: true,
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  const handleClearCart = async () => {
    if (!token) return;
    setCartBusy(true);
    try {
      const res = await clearCartApi(token);
      setCart(res.cart);
      setPreview(null);
    } finally {
      setCartBusy(false);
    }
  };

  const handlePreviewOrder = async () => {
    if (!token) return;
    setCartBusy(true);
    setConfirmError(null);
    try {
      const res = await previewOrderApi(token);
      setPreview(res.preview);
    } catch (err) {
      setChatError(
        err instanceof Error ? err.message : "Could not preview order.",
      );
    } finally {
      setCartBusy(false);
    }
  };

  const handleConfirmOrder = async (acknowledgedHighValue: boolean) => {
    if (!token || !preview) return;
    setCartBusy(true);
    setConfirmError(null);
    try {
      if (preview.requiresHighValueAck && acknowledgedHighValue) {
        await acknowledgeHighValueApi(
          token,
          preview.confirmationId,
          preview.totalAmount,
        );
      }
      const placed = await placeOrderApi(token, preview.confirmationId);
      setPreview(null);
      const updatedCart = await fetchCart(token);
      setCart(updatedCart.cart);
      setMessages((prev) => [
        ...prev,
        {
          id: `o_${Date.now()}`,
          role: "assistant",
          content: `Order ${placed.order.orderCode} placed! Status: ${placed.order.status} · Total: ₹${placed.order.totalAmount} · City: ${placed.order.deliveryCity}.`,
        },
      ]);
    } catch (err) {
      setConfirmError(
        err instanceof Error ? err.message : "Order placement failed.",
      );
    } finally {
      setCartBusy(false);
    }
  };

  if (!authReady) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-navy/60">
        Loading Twiggy Genie...
      </div>
    );
  }

  if (!token || !user || !profile) {
    return <AuthCard onAuthenticated={handleAuthenticated} />;
  }

  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b border-sand bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3.5">
          <div>
            <h1 className="text-lg font-bold tracking-tight text-navy">
              Twiggy <span className="text-coral">Genie</span>
            </h1>
            <p className="text-xs text-navy/60">
              {profile.city} · {profile.diet}
              {profile.allergens.length > 0
                ? ` · avoid: ${profile.allergens.join(", ")}`
                : ""}
              {profile.budget !== null ? ` · budget: ₹${profile.budget}` : ""}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleNewConversation}
              className="rounded-lg border border-sand px-3 py-1.5 text-xs font-medium text-navy hover:bg-cream"
            >
              New chat
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="rounded-lg border border-sand px-3 py-1.5 text-xs font-medium text-navy/70 hover:bg-cream"
            >
              Sign out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto grid w-full max-w-6xl flex-1 grid-cols-1 gap-5 px-4 py-5 lg:grid-cols-3">
        <section className="flex min-h-[70vh] flex-col rounded-2xl border border-sand bg-white shadow-sm lg:col-span-2">
          <div className="flex-1 space-y-4 overflow-y-auto p-5">
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex flex-col ${
                  msg.role === "user" ? "items-end" : "items-start"
                }`}
              >
                <div
                  className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                    msg.role === "user"
                      ? "bg-navy text-white"
                      : msg.isError
                        ? "border border-red-200 bg-red-50 text-red-700"
                        : "bg-cream text-navy"
                  }`}
                >
                  <p className="whitespace-pre-wrap">{msg.content}</p>
                  {msg.latencyMs !== undefined && (
                    <p className="mt-1 text-[10px] text-navy/45">
                      {msg.latencyMs}ms
                    </p>
                  )}
                </div>
                {msg.toolTraces && msg.toolTraces.length > 0 && (
                  <div className="w-full max-w-[85%]">
                    <ToolTrace traces={msg.toolTraces} />
                  </div>
                )}
              </div>
            ))}

            {sending && (
              <div className="flex items-start">
                <div className="rounded-2xl bg-cream px-4 py-2.5 text-sm text-navy/60">
                  Genie is checking restaurants & calling MCP tools...
                </div>
              </div>
            )}
            <div ref={endRef} />
          </div>

          {chatError && (
            <div className="mx-5 mb-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {chatError}
            </div>
          )}

          <form
            onSubmit={handleSend}
            className="flex gap-2 border-t border-sand p-4"
          >
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={sending}
              placeholder="Ask Genie: 'Find spicy veg food under ₹350 in Bengaluru'"
              className="flex-1 rounded-xl border border-sand bg-cream/60 px-4 py-2.5 text-sm text-navy outline-none focus:border-coral disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={sending || !input.trim()}
              className="rounded-xl bg-coral px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-coral-dark disabled:opacity-50"
            >
              Send
            </button>
          </form>
        </section>

        <CartSidebar
          cart={cart}
          busy={cartBusy}
          onPreviewOrder={handlePreviewOrder}
          onClearCart={handleClearCart}
        />
      </main>

      {preview && (
        <OrderConfirmModal
          key={preview.confirmationId}
          preview={preview}
          busy={cartBusy}
          error={confirmError}
          onConfirm={handleConfirmOrder}
          onCancel={() => {
            setPreview(null);
            setConfirmError(null);
          }}
        />
      )}
    </div>
  );
}
