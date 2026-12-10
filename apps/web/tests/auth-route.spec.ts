const { handlers } = vi.hoisted(() => ({ handlers: { GET: vi.fn(), POST: vi.fn() } }));
vi.mock("@/lib/auth", () => ({ handlers }));

/** Spec 016 R5 (review H3): Auth.js `handlers` must be mounted at /api/auth/[...nextauth]. */
test("re-exports the Auth.js GET and POST handlers", async () => {
	const route = await import("@/app/api/auth/[...nextauth]/route");

	expect(route.GET).toBe(handlers.GET);
	expect(route.POST).toBe(handlers.POST);
});
