import { describe, expect, it } from "bun:test";
import { NextRequest } from "next/server";
import { proxy } from "./proxy";

function makeRequest(
  path: string,
  init?: { method?: string; headers?: Record<string, string> }
): NextRequest {
  return new NextRequest(new URL(path, "http://localhost:3000"), init);
}

describe("proxy default protection", () => {
  it("allows public routes without a session cookie and sets security headers", () => {
    for (const path of ["/", "/unlock", "/api/auth/passkey/verify"]) {
      const res = proxy(makeRequest(path));
      expect(res.status).toBe(200);
      expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(res.headers.get("X-Frame-Options")).toBe("DENY");
    }
  });

  it("redirects unauthenticated non-public page routes to /unlock with next param", () => {
    for (const path of ["/studio", "/some-new-page?tab=1"]) {
      const res = proxy(makeRequest(path));
      expect(res.status).toBe(307);
      const location = new URL(res.headers.get("location")!);
      expect(location.pathname).toBe("/unlock");
      expect(location.searchParams.get("next")).toBe(path);
      expect(res.headers.get("X-Frame-Options")).toBe("DENY");
    }
  });

  it("returns 401 for unauthenticated non-public API routes", () => {
    for (const path of ["/api/chat", "/api/export-dxf", "/api/future"]) {
      const res = proxy(makeRequest(path));
      expect(res.status).toBe(401);
      expect(res.headers.get("X-Frame-Options")).toBe("DENY");
    }
  });

  it("returns 403 for cross-origin mutating requests to non-public API routes", () => {
    const res = proxy(
      makeRequest("/api/future", {
        method: "POST",
        headers: { origin: "https://evil.example" },
      })
    );
    expect(res.status).toBe(403);
    expect(res.headers.get("X-Frame-Options")).toBe("DENY");
  });
});
