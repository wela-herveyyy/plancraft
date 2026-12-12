"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

interface PasskeyGateProps {
  nextPath: string;
}

export function PasskeyGate({ nextPath }: PasskeyGateProps) {
  const router = useRouter();
  const [passkey, setPasskey] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!passkey.trim() || isSubmitting) return;

    setIsSubmitting(true);
    setError(null);

    try {
      const res = await fetch("/api/auth/passkey/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passkey: passkey.trim() }),
      });

      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
        setError(data.message ?? data.error ?? "Invalid passkey. Please try again.");
        return;
      }

      router.push(nextPath);
      router.refresh();
    } catch {
      setError("Network error while verifying passkey.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="canvas-dot-grid flex min-h-dvh flex-col items-center justify-center px-4 py-12 text-[var(--pc-on-surface)]">
      <div className="animate-surface-enter w-full max-w-md rounded-xl border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] p-6 shadow-sm sm:p-8">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#1d4ed8] font-display text-sm font-bold text-white">
            PC
          </div>
          <div>
            <h1 className="font-display text-lg font-semibold">
              Unlock PlanCraft Studio
            </h1>
            <p className="text-xs text-[var(--pc-on-surface-variant)]">
              Enter your workspace passkey to access AI floorplan chat
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label
              htmlFor="passkey-input"
              className="block text-xs font-semibold text-[var(--pc-on-surface)]"
            >
              Studio Passkey
            </label>
            <input
              id="passkey-input"
              type="password"
              autoComplete="current-password"
              autoFocus
              required
              value={passkey}
              onChange={(e) => setPasskey(e.target.value)}
              placeholder="Enter access passkey..."
              className="font-mono-tabular w-full rounded-lg border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-low)] px-3.5 py-2.5 text-sm text-[var(--pc-on-surface)] placeholder:text-[var(--pc-on-surface-variant)] focus:border-[var(--pc-primary)] focus:outline-none"
            />
          </div>

          {error && (
            <p
              role="alert"
              className="rounded-md border border-[#fca5a5] bg-[#fef2f2] px-3 py-2 text-xs font-medium text-[#b91c1c]"
            >
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={isSubmitting || !passkey.trim()}
            className="w-full rounded-lg bg-[#1d4ed8] px-4 py-2.5 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-50"
          >
            {isSubmitting ? "Verifying…" : "Unlock workspace"}
          </button>
        </form>

        <div className="mt-6 flex items-center justify-between border-t border-[var(--pc-outline-variant)] pt-4 text-xs text-[var(--pc-on-surface-variant)]">
          <span>Protected by Better Auth</span>
          <Link href="/" className="font-semibold text-[var(--pc-primary)] hover:underline">
            ← Back to home
          </Link>
        </div>
      </div>
    </div>
  );
}
