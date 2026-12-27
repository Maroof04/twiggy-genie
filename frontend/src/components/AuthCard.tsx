"use client";

import React, { useState } from "react";
import { loginAccount, registerAccount } from "@/lib/api";
import type { Diet, UserInfo, UserProfile } from "@/lib/types";

const ALLERGEN_OPTIONS = [
  "peanut",
  "dairy",
  "gluten",
  "soy",
  "tree_nut",
  "egg",
  "shellfish",
];

interface AuthCardProps {
  onAuthenticated: (token: string, user: UserInfo, profile: UserProfile) => void;
}

export function AuthCard({ onAuthenticated }: AuthCardProps) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [diet, setDiet] = useState<Diet>("veg");
  const [allergens, setAllergens] = useState<string[]>([]);
  const [city, setCity] = useState("Bengaluru");
  const [budget, setBudget] = useState("500");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const toggleAllergen = (a: string) => {
    setAllergens((prev) =>
      prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a],
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (mode === "login") {
        const res = await loginAccount({ email, password });
        onAuthenticated(res.token, res.user, res.profile);
      } else {
        const parsedBudget = budget.trim() === "" ? null : Number(budget);
        const res = await registerAccount({
          name,
          email,
          password,
          diet,
          allergens,
          city,
          budget: parsedBudget,
        });
        onAuthenticated(res.token, res.user, res.profile);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-4 py-12">
      <div className="mb-8 text-center">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-coral">
          Twiggy Commerce + MCP
        </p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight text-navy">
          Twiggy Genie
        </h1>
        <p className="mt-2 text-sm text-navy/70">
          Sign in to order food naturally with Gemini over the remote MCP server.
        </p>
      </div>

      <div className="rounded-2xl border border-sand bg-white p-6 shadow-sm">
        <div className="mb-6 grid grid-cols-2 rounded-lg bg-cream p-1">
          <button
            type="button"
            onClick={() => {
              setMode("login");
              setError(null);
            }}
            className={`rounded-md py-2 text-sm font-medium transition ${
              mode === "login"
                ? "bg-white text-navy shadow-sm"
                : "text-navy/60 hover:text-navy"
            }`}
          >
            Sign in
          </button>
          <button
            type="button"
            onClick={() => {
              setMode("register");
              setError(null);
            }}
            className={`rounded-md py-2 text-sm font-medium transition ${
              mode === "register"
                ? "bg-white text-navy shadow-sm"
                : "text-navy/60 hover:text-navy"
            }`}
          >
            Create account
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === "register" && (
            <div>
              <label className="mb-1 block text-xs font-medium text-navy/80">
                Full name
              </label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-lg border border-sand bg-cream/50 px-3 py-2 text-sm text-navy outline-none focus:border-coral"
                placeholder="Aarav Sharma"
              />
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-medium text-navy/80">
              Email
            </label>
            <input
              required
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-lg border border-sand bg-cream/50 px-3 py-2 text-sm text-navy outline-none focus:border-coral"
              placeholder="you@example.com"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-navy/80">
              Password
            </label>
            <input
              required
              type="password"
              minLength={mode === "register" ? 8 : 1}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-lg border border-sand bg-cream/50 px-3 py-2 text-sm text-navy outline-none focus:border-coral"
              placeholder="At least 8 characters"
            />
          </div>

          {mode === "register" && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-navy/80">
                    City
                  </label>
                  <input
                    required
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className="w-full rounded-lg border border-sand bg-cream/50 px-3 py-2 text-sm text-navy outline-none focus:border-coral"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-navy/80">
                    Budget limit (₹)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={budget}
                    onChange={(e) => setBudget(e.target.value)}
                    className="w-full rounded-lg border border-sand bg-cream/50 px-3 py-2 text-sm text-navy outline-none focus:border-coral"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-navy/80">
                  Diet
                </label>
                <select
                  value={diet}
                  onChange={(e) => setDiet(e.target.value as Diet)}
                  className="w-full rounded-lg border border-sand bg-cream/50 px-3 py-2 text-sm text-navy outline-none focus:border-coral"
                >
                  <option value="veg">Vegetarian</option>
                  <option value="jain">Jain</option>
                  <option value="eggetarian">Eggetarian</option>
                  <option value="nonveg">Non-vegetarian</option>
                </select>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-navy/80">
                  Allergens to avoid
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {ALLERGEN_OPTIONS.map((a) => {
                    const selected = allergens.includes(a);
                    return (
                      <button
                        key={a}
                        type="button"
                        onClick={() => toggleAllergen(a)}
                        className={`rounded-full border px-2.5 py-1 text-xs font-medium transition ${
                          selected
                            ? "border-coral bg-coral/10 text-coral"
                            : "border-sand bg-cream/60 text-navy/70 hover:border-navy/30"
                        }`}
                      >
                        {a}
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-lg bg-coral py-2.5 text-sm font-semibold text-white transition hover:bg-coral-dark disabled:opacity-60"
          >
            {loading
              ? "Please wait..."
              : mode === "login"
                ? "Sign in"
                : "Create account"}
          </button>
        </form>
      </div>
    </div>
  );
}
