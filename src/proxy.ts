import { NextResponse, type NextRequest } from "next/server";
import { getSessionCookie } from "better-auth/cookies";

const CSP_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

function applySecurityHeaders(res: NextResponse): NextResponse {
  res.headers.set("X-Content-Type-Options", "nosniff");
  res.headers.set("X-Frame-Options", "DENY");
  res.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  res.headers.set(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=()"
  );
  res.headers.set("Content-Security-Policy", CSP_POLICY);
  return res;
}

function isPublicPath(pathname: string): boolean {
  return (
    pathname === "/" ||
    pathname === "/unlock" ||
    pathname.startsWith("/unlock/") ||
    pathname === "/api/auth" ||
    pathname.startsWith("/api/auth/")
  );
}

function isApiPath(pathname: string): boolean {
  return pathname === "/api" || pathname.startsWith("/api/");
}

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  if (isPublicPath(pathname)) {
    return applySecurityHeaders(NextResponse.next());
  }

  // Same-origin CSRF guard on mutating API calls
  if (
    isApiPath(pathname) &&
    request.method !== "GET" &&
    request.method !== "HEAD" &&
    request.method !== "OPTIONS"
  ) {
    const origin = request.headers.get("origin");
    if (origin) {
      try {
        const originHost = new URL(origin).host;
        if (originHost !== request.nextUrl.host) {
          return applySecurityHeaders(
            NextResponse.json({ error: "Forbidden origin." }, { status: 403 })
          );
        }
      } catch {
        return applySecurityHeaders(
          NextResponse.json({ error: "Invalid origin." }, { status: 403 })
        );
      }
    }
  }

  // Defense-in-depth Better Auth cookie gate (full JWE check remains in route/page handlers)
  const sessionCookie = getSessionCookie(request);

  if (!sessionCookie) {
    if (isApiPath(pathname)) {
      return applySecurityHeaders(
        NextResponse.json(
          { error: "Unauthorized. Please unlock with your passkey." },
          { status: 401 }
        )
      );
    }

    const unlockUrl = new URL("/unlock", request.url);
    unlockUrl.searchParams.set("next", `${pathname}${search}`);
    return applySecurityHeaders(NextResponse.redirect(unlockUrl));
  }

  return applySecurityHeaders(NextResponse.next());
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
