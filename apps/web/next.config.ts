import type { NextConfig } from "next";

// Baseline response headers for every path. There is no script/style CSP here:
// Next.js inline scripts need a per-request nonce, which is a separate design.
const securityHeaders = [
	{ key: "X-Content-Type-Options", value: "nosniff" },
	{ key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
	{ key: "X-Frame-Options", value: "DENY" },
	{ key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
	// React Compiler auto-memoization (removes the need for manual useMemo/useCallback).
	reactCompiler: true,
	// The dev server listens on 127.0.0.1, and without this it refuses its own scripts
	// to a page opened by that address (the page then never hydrates).
	allowedDevOrigins: ["127.0.0.1"],
	async headers() {
		return [{ source: "/:path*", headers: securityHeaders }];
	},
};

export default nextConfig;
