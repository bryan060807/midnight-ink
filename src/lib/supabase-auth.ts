import { createHash, randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { getRequiredAuthConfig, assertTrustedHost, hashAuthToken, readCookie, safeReturnTo, sessionCookieName, type AuthConfig } from "./auth-config";
import { createLoginTransaction, consumeLoginTransaction, createSession, revokeSession } from "./auth-store";
import { getDatabase } from "./db";

const provider = "custom:aibry-id";
const issuer = "https://id.aibrylabs.com";
const opaque = () => randomBytes(32).toString("base64url");
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const cookieName = (config: AuthConfig) => config.secureCookies ? "__Host-mi_supabase_login" : "mi_supabase_login";
const options = (config: AuthConfig) => ({ httpOnly: true, secure: config.secureCookies, sameSite: "lax" as const, path: "/" });
function redirect(url: string | URL) {
  const response = NextResponse.redirect(url, 303);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}
function settings() {
  const url = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_PUBLISHABLE_KEY?.trim();
  if (url !== "https://wwymdttlyyfgtbjgadrs.supabase.co" || !key?.startsWith("sb_publishable_")) throw new Error("Supabase configuration unavailable");
  return { url, key };
}
function failure(config: AuthConfig) {
  const response = redirect(new URL("/login?error=callback", config.appOrigin));
  response.cookies.set(cookieName(config), "", { ...options(config), maxAge: 0 });
  return response;
}
export async function beginSupabaseLogin(request: Request) {
  if (process.env.SUPABASE_AUTH_ENABLED !== "true") return new NextResponse("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  const config = getRequiredAuthConfig();
  try { assertTrustedHost(request, config); } catch { return new NextResponse("Invalid host", { status: 400, headers: { "Cache-Control": "no-store" } }); }
  try {
    const { url } = settings();
    const browser = opaque();
    const verifier = opaque() + opaque();
    await createLoginTransaction({
      stateHash: hash("supabase:" + browser),
      browserHash: hash(browser),
      nonce: opaque(),
      pkceVerifier: verifier,
      returnTo: safeReturnTo(new URL(request.url).searchParams.get("returnTo")),
      expiresAt: Date.now() + config.transactionTtlMs,
    });
    const authorize = new URL("/auth/v1/authorize", url);
    authorize.searchParams.set("provider", provider);
    authorize.searchParams.set("redirect_to", config.appOrigin + "/auth/supabase/callback");
    authorize.searchParams.set("code_challenge", createHash("sha256").update(verifier).digest("base64url"));
    authorize.searchParams.set("code_challenge_method", "s256");
    const response = redirect(authorize);
    response.cookies.set(cookieName(config), browser, { ...options(config), maxAge: Math.floor(config.transactionTtlMs / 1000) });
    return response;
  } catch {
    return failure(config);
  }
}
export async function finishSupabaseLogin(request: Request) {
  if (process.env.SUPABASE_AUTH_ENABLED !== "true") return new NextResponse("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  const config = getRequiredAuthConfig();
  try { assertTrustedHost(request, config); } catch { return new NextResponse("Invalid host", { status: 400, headers: { "Cache-Control": "no-store" } }); }
  try {
    const { url, key } = settings();
    const query = new URL(request.url).searchParams;
    const browser = readCookie(request, cookieName(config));
    if (!browser) return failure(config);
    const transaction = await consumeLoginTransaction(hash("supabase:" + browser), hash(browser));
    const code = query.get("code");
    if (!transaction || !code || code.length > 2048 || query.getAll("code").length !== 1 || query.has("error") || query.has("access_token") || query.has("id_token")) return failure(config);
    const exchange = await fetch(url + "/auth/v1/token?grant_type=pkce", {
      method: "POST",
      headers: { apikey: key, "Content-Type": "application/json" },
      body: JSON.stringify({ auth_code: code, code_verifier: transaction.pkceVerifier }),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    if (!exchange.ok) return failure(config);
    const tokens = await exchange.json();
    if (typeof tokens.access_token !== "string") return failure(config);
    const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    const { data, error } = await client.auth.getUser(tokens.access_token);
    if (error || !data.user) return failure(config);
    const identities = data.user.identities ?? [];
    if (identities.length !== 1 || identities[0].provider !== provider) return failure(config);
    const subject = identities[0].identity_data?.sub;
    if (typeof subject !== "string" || !subject || subject.length > 255 || subject.trim() !== subject) return failure(config);
    // Only existing workspaces are eligible during the initial rollout.
    const matches = await getDatabase().query<{ profileId: string }>(
      'SELECT "profileId" FROM "OidcIdentity" WHERE "issuer"=$1 AND "subject"=$2',
      [issuer, subject],
    );
    if (matches.rows.length !== 1) return failure(config);
    const token = opaque();
    const expiresAt = Date.now() + config.sessionTtlMs;
    await createSession(matches.rows[0].profileId, hashAuthToken(token, config), expiresAt);
    const previous = readCookie(request, sessionCookieName(config));
    if (previous) await revokeSession(hashAuthToken(previous, config));
    const response = redirect(new URL(safeReturnTo(transaction.returnTo), config.appOrigin));
    response.cookies.set(cookieName(config), "", { ...options(config), maxAge: 0 });
    response.cookies.set(sessionCookieName(config), token, { ...options(config), expires: new Date(expiresAt) });
    return response;
  } catch {
    return failure(config);
  }
}
