import { networkInterfaces } from "node:os";
import type { NextConfig } from "next";

// Baseline response headers for every path. There is no script/style CSP here:
// Next.js inline scripts need a per-request nonce, which is a separate design.
const securityHeaders = [
	{ key: "X-Content-Type-Options", value: "nosniff" },
	{ key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
	{ key: "X-Frame-Options", value: "DENY" },
	{ key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

// Without these, a page opened through this machine's LAN address gets a 403 for `/_next/hmr`
// and never becomes interactive.
function lanAddresses(): string[] {
	return Object.values(networkInterfaces())
		.flatMap((addresses) => addresses ?? [])
		.filter(({ family, internal }) => family === "IPv4" && !internal)
		.map(({ address }) => address);
}

const nextConfig: NextConfig = {
	// React Compiler auto-memoization (removes the need for manual useMemo/useCallback).
	reactCompiler: true,
	// The loopback server needs no entry. Under `mise run dev:lan` (`--hostname 0.0.0.0`) Next.js
	// allows only `localhost` by itself.
	allowedDevOrigins: process.env.DEV_LAN === "1" ? ["127.0.0.1", ...lanAddresses()] : [],
	async headers() {
		return [{ source: "/:path*", headers: securityHeaders }];
	},
};

export default nextConfig;
