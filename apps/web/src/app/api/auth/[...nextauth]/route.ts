import { handlers } from "@/lib/auth";

/**
 * Auth.js route handlers (`/api/auth/*`: sign-in, callback, session, sign-out).
 *
 * Mounting them is what makes the session the cost-bearing routes now require
 * (`@/lib/access-guard`, spec 016 R1/R5) obtainable at all: `handlers` was
 * exported from `@/lib/auth` but never wired to a route, so nobody could sign in
 * (review H3). This is wiring only — the IdP is chosen by `AUTH_IDP` and the
 * role is resolved from the allow-list, both unchanged (ADR-0006).
 */
export const { GET, POST } = handlers;
