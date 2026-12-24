import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  create: vi.fn(), consume: vi.fn(), session: vi.fn(), revoke: vi.fn(),
  query: vi.fn(), getUser: vi.fn(),
}));
vi.mock("../src/lib/auth-store", () => ({
  createLoginTransaction: mocks.create, consumeLoginTransaction: mocks.consume,
  createSession: mocks.session, revokeSession: mocks.revoke,
}));
vi.mock("../src/lib/db", () => ({ getDatabase: () => ({ query: mocks.query }) }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ auth: { getUser: mocks.getUser } }) }));
import { beginSupabaseLogin, finishSupabaseLogin } from "../src/lib/supabase-auth";
import { createHash } from "node:crypto";
const origin = "https://ink.aibrylabs.com";
const browser = "a".repeat(43);
const cookie = "__Host-mi_supabase_login=" + browser;
const callback = (query = "code=example", cookies = cookie) => new Request(origin + "/auth/supabase/callback?" + query, { headers: { cookie: cookies } });
describe("Supabase authentication bridge", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("APP_ORIGIN", origin);
    vi.stubEnv("SUPABASE_AUTH_ENABLED", "true");
    vi.stubEnv("SESSION_SECRET", "test-only-session-secret-not-for-production-123456789");
    vi.stubEnv("AIBRY_ID_CLIENT_ID", "midnight-ink-public-web");
    vi.stubEnv("AIBRY_ID_ISSUER", "https://id.aibrylabs.com");
    vi.stubEnv("SUPABASE_URL", "https://wwymdttlyyfgtbjgadrs.supabase.co");
    vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
    mocks.consume.mockResolvedValue({ pkceVerifier: "v".repeat(86), returnTo: "/studio" });
    mocks.query.mockResolvedValue({ rows: [{ profileId: "existing-profile" }] });
    mocks.getUser.mockResolvedValue({ data: { user: { identities: [{ provider: "custom:aibry-id", identity_data: { sub: "original-subject" } }] } }, error: null });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ access_token: "test-token" }) }));
  });
  it("disables both routes when the feature flag is off", async () => {
    vi.stubEnv("SUPABASE_AUTH_ENABLED", "false");
    expect((await beginSupabaseLogin(new Request(origin + "/auth/supabase/login"))).status).toBe(404);
    expect((await finishSupabaseLogin(callback())).status).toBe(404);
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.consume).not.toHaveBeenCalled();
  });
  it("rejects untrusted hosts without creating a session", async () => {
    const request = new Request("https://untrusted.example/auth/supabase/login", { headers: { host: "untrusted.example" } });
    expect((await beginSupabaseLogin(request)).status).toBe(400);
    expect((await finishSupabaseLogin(request)).status).toBe(400);
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.consume).not.toHaveBeenCalled();
  });
  it("rejects accounts with additional linked providers", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { identities: [{ provider: "custom:aibry-id", identity_data: { sub: "original-subject" } }, { provider: "email" }] } }, error: null });
    await finishSupabaseLogin(callback());
    expect(mocks.query).not.toHaveBeenCalled();
    expect(mocks.session).not.toHaveBeenCalled();
  });
  it("generates a browser-bound PKCE challenge", async () => {
    const response = await beginSupabaseLogin(new Request(origin + "/auth/supabase/login"));
    const target = new URL(response.headers.get("location")!);
    const transaction = mocks.create.mock.calls[0][0];
    expect(target.searchParams.get("provider")).toBe("custom:aibry-id");
    expect(target.searchParams.get("code_challenge")).toBe(createHash("sha256").update(transaction.pkceVerifier).digest("base64url"));
    expect(response.headers.get("set-cookie")).toMatch(/HttpOnly/i);
    expect(response.headers.get("set-cookie")).toMatch(/Secure/i);
  });
  it("rejects callbacks without a browser cookie", async () => {
    await finishSupabaseLogin(callback("code=example", ""));
    expect(mocks.consume).not.toHaveBeenCalled();
    expect(mocks.session).not.toHaveBeenCalled();
  });
  it("rejects expired or replayed transactions", async () => {
    mocks.consume.mockResolvedValue(null);
    await finishSupabaseLogin(callback());
    expect(fetch).not.toHaveBeenCalled();
    expect(mocks.session).not.toHaveBeenCalled();
  });
  it("rejects failed token exchange", async () => {
    vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 401 }));
    await finishSupabaseLogin(callback());
    expect(mocks.session).not.toHaveBeenCalled();
  });
  it("rejects unknown workspaces", async () => {
    mocks.query.mockResolvedValue({ rows: [] });
    await finishSupabaseLogin(callback());
    expect(mocks.session).not.toHaveBeenCalled();
  });
  it("rejects duplicate authorization codes", async () => {
    await finishSupabaseLogin(callback("code=a&code=b"));
    expect(fetch).not.toHaveBeenCalled();
  });
  it("creates a session for the existing exact subject", async () => {
    const response = await finishSupabaseLogin(callback());
    expect(mocks.query.mock.calls[0][1]).toEqual(["https://id.aibrylabs.com", "original-subject"]);
    expect(mocks.session).toHaveBeenCalledWith("existing-profile", expect.stringMatching(/^[a-f0-9]{64}$/), expect.any(Number));
    expect(response.headers.get("location")).toBe(origin + "/studio");
    expect(response.headers.get("set-cookie")).toContain("__Host-mi_session=");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});
