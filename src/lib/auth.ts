import crypto from "node:crypto";
import { betterAuth } from "better-auth";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { nextCookies } from "better-auth/next-js";

function verifyTimingSafe(input: string, expected: string): boolean {
  const a = Buffer.from(input, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

const passkeyGatePlugin = () => ({
  id: "passkey-gate",
  endpoints: {
    verifyPasskey: createAuthEndpoint(
      "/passkey/verify",
      { method: "POST" },
      async (ctx) => {
        const expected = process.env.ACCESS_PASSKEY?.trim();
        if (!expected) {
          throw new APIError("INTERNAL_SERVER_ERROR", {
            message: "ACCESS_PASSKEY is not configured on the server.",
          });
        }

        const body = (ctx.body ?? {}) as { passkey?: unknown };
        const candidate =
          typeof body.passkey === "string" ? body.passkey.trim() : "";

        if (!candidate || !verifyTimingSafe(candidate, expected)) {
          throw new APIError("UNAUTHORIZED", {
            message: "Invalid passkey.",
          });
        }

        const now = new Date();
        const maxAgeMs = 1000 * 60 * 60 * 24 * 7;
        await setSessionCookie(ctx, {
          user: {
            id: "plancraft-member",
            email: "member@plancraft.local",
            name: "PlanCraft Member",
            emailVerified: true,
            createdAt: now,
            updatedAt: now,
          },
          session: {
            id: crypto.randomUUID(),
            token: crypto.randomUUID(),
            userId: "plancraft-member",
            expiresAt: new Date(Date.now() + maxAgeMs),
            createdAt: now,
            updatedAt: now,
          },
        });

        return ctx.json({ ok: true });
      }
    ),
  },
});

export const auth = betterAuth({
  secret: process.env.BETTER_AUTH_SECRET || "dev-fallback-secret-change-in-prod-32",
  baseURL:
    process.env.BETTER_AUTH_URL ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:3000"),
  session: {
    cookieCache: {
      enabled: true,
      maxAge: 60 * 60 * 24 * 7,
      strategy: "jwe",
    },
  },
  plugins: [passkeyGatePlugin(), nextCookies()],
});

export async function getServerSession(hdrs: Headers) {
  try {
    return await auth.api.getSession({ headers: hdrs });
  } catch {
    return null;
  }
}
