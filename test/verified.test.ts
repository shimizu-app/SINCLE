import { test } from "node:test";
import assert from "node:assert/strict";
import { createServerClient } from "@supabase/ssr";

/*
 * ログインの確認を「手元での署名の検証」に変えた（lib/supabase/verified.ts）。
 * ここを間違えると、全員が入れなくなるか、だれでも入れてしまう。
 * 本物と同じ形（ES256 で署名したトークン・@supabase/ssr の Cookie）で、通しで確かめる。
 * Supabase には繋がない。fetch を偽物に差し替えて、どこに何回問い合わせたかも数える。
 */

const URL_BASE = "https://testref.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_URL = URL_BASE;
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_test";

const { verifiedUser } = await import("../lib/supabase/verified");
const { updateSession } = await import("../lib/supabase/middleware");
const { isOutage } = await import("../lib/auth-errors");
const { NextRequest } = await import("next/server");

/* ── 鍵と、署名つきトークン ── */

const b64url = (data: ArrayBuffer | Uint8Array | string) =>
  Buffer.from(typeof data === "string" ? data : new Uint8Array(data as ArrayBuffer)).toString("base64url");

const KID = "test-key-1";
const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const publicJwk = { ...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid: KID, alg: "ES256", use: "sig" };

async function sign(payload: Record<string, unknown>, key: CryptoKey = pair.privateKey) {
  const head = b64url(JSON.stringify({ alg: "ES256", kid: KID, typ: "JWT" }));
  const body = b64url(JSON.stringify(payload));
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, Buffer.from(`${head}.${body}`));
  return `${head}.${body}.${b64url(sig)}`;
}

const now = () => Math.floor(Date.now() / 1000);
const USER = { id: "11111111-1111-4111-8111-111111111111", email: "haru@example.jp" };
const claims = (exp: number) => ({ sub: USER.id, email: USER.email, role: "authenticated", aud: "authenticated", exp, iat: now() - 10 });

/* ── 偽物の Supabase ── */

const calls = { user: 0, jwks: 0, refresh: 0 };
let jwksDown = false;
let freshToken = "";

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  if (url.pathname.endsWith("/.well-known/jwks.json")) {
    calls.jwks++;
    if (jwksDown) throw new TypeError("fetch failed");
    return json({ keys: [publicJwk] });
  }
  if (url.pathname.endsWith("/auth/v1/user")) {
    calls.user++;
    return json({ id: USER.id, email: USER.email, aud: "authenticated", role: "authenticated" });
  }
  if (url.pathname.endsWith("/auth/v1/token")) {
    calls.refresh++;
    const body = JSON.parse(String(init?.body ?? "{}")) as { refresh_token?: string };
    if (body.refresh_token !== "refresh-ok") return json({ error: "invalid_grant" }, 400);
    return json({
      access_token: freshToken,
      refresh_token: "refresh-next",
      token_type: "bearer",
      expires_in: 3600,
      expires_at: now() + 3600,
      user: { id: USER.id, email: USER.email, aud: "authenticated", role: "authenticated" },
    });
  }
  return json({}, 404);
}) as typeof fetch;

/* ── Cookie の入れ物 ── */

type Jar = Map<string, string>;

function client(jar: Jar) {
  return createServerClient(URL_BASE, "sb_publishable_test", {
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (list) => list.forEach(({ name, value }) => (value ? jar.set(name, value) : jar.delete(name))),
    },
  });
}

/** ログインした状態の Cookie を、本物のライブラリに作らせる */
async function loggedIn(accessToken: string, refreshToken = "refresh-ok") {
  const jar: Jar = new Map();
  const session = {
    access_token: accessToken,
    refresh_token: refreshToken,
    token_type: "bearer",
    expires_in: 3600,
    expires_at: (JSON.parse(Buffer.from(accessToken.split(".")[1], "base64url").toString()) as { exp: number }).exp,
    user: { id: USER.id, email: USER.email, aud: "authenticated", role: "authenticated" },
  };
  // @supabase/ssr の Cookie の形：sb-<ref>-auth-token = "base64-" + base64url(JSON)
  jar.set("sb-testref-auth-token", `base64-${b64url(JSON.stringify(session))}`);
  return jar;
}

const reset = () => Object.assign(calls, { user: 0, jwks: 0, refresh: 0 });

/* ── 確かめる ── */

test("正しいトークンなら本人がわかる。Supabase への問い合わせ（/user）はしない", async () => {
  const jar = await loggedIn(await sign(claims(now() + 3600)));
  reset();
  const { user, error } = await verifiedUser(client(jar));
  assert.equal(error, null);
  assert.deepEqual(user, USER);
  assert.equal(calls.user, 0, "getUser に戻っていない");
  assert.equal(calls.refresh, 0);

  // 2回目は公開鍵も取りに行かない（おぼえている）
  const before = calls.jwks;
  const again = await verifiedUser(client(jar));
  assert.deepEqual(again.user, USER);
  assert.equal(calls.jwks, before, "公開鍵はおぼえている");
  assert.equal(calls.user, 0);
});

test("Cookie が無ければ未ログイン", async () => {
  reset();
  const { user } = await verifiedUser(client(new Map()));
  assert.equal(user, null);
  assert.equal(calls.user, 0);
});

test("中身を書き換えたトークンは通らない（別人の id にしても、署名が合わない）", async () => {
  const good = await sign(claims(now() + 3600));
  const [head, , sig] = good.split(".");
  const forged = `${head}.${b64url(JSON.stringify({ ...claims(now() + 3600), sub: "99999999-9999-4999-8999-999999999999" }))}.${sig}`;
  const { user } = await verifiedUser(client(await loggedIn(forged)));
  assert.equal(user, null);
});

test("別の鍵で署名したトークンは通らない", async () => {
  const other = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const fake = await sign(claims(now() + 3600), other.privateKey);
  const { user } = await verifiedUser(client(await loggedIn(fake)));
  assert.equal(user, null);
});

test("期限が切れていたら取り直して、新しい Cookie を入れる", async () => {
  freshToken = await sign(claims(now() + 3600));
  const jar = await loggedIn(await sign(claims(now() - 60)));
  reset();
  const { user } = await verifiedUser(client(jar));
  assert.deepEqual(user, USER);
  assert.equal(calls.refresh, 1);
  // Cookie は長いと分割される（.0 .1 …）。つなげて読む
  const joined = [...jar.entries()]
    .filter(([k]) => k.startsWith("sb-testref-auth-token"))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, v]) => v)
    .join("")
    .replace(/^base64-/, "");
  const stored = JSON.parse(Buffer.from(joined, "base64url").toString()) as { access_token: string; refresh_token: string };
  assert.equal(stored.access_token, freshToken);
  assert.equal(stored.refresh_token, "refresh-next");
});

test("取り直しもできなければ未ログイン（古い Cookie で入り続けられない）", async () => {
  const jar = await loggedIn(await sign(claims(now() - 60)), "refresh-revoked");
  const { user } = await verifiedUser(client(jar));
  assert.equal(user, null);
});

/* ── 入口（middleware）── */

function request(path: string, jar: Jar) {
  const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
  return new NextRequest(`https://sincle.example${path}`, { headers: cookie ? { cookie } : {} });
}

test("入口：ログイン中ならそのまま通す。未ログインなら /auth へ", async () => {
  const jar = await loggedIn(await sign(claims(now() + 3600)));
  reset();
  const ok = await updateSession(request("/customers", jar));
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("location"), null);
  assert.equal(calls.user, 0);

  const out = await updateSession(request("/customers?view=all", new Map()));
  assert.equal(out.status, 307);
  assert.match(out.headers.get("location") ?? "", /\/auth\?.*next=%2Fcustomers/);

  // 予約ページなど、未ログインで開く場所はそのまま
  const open = await updateSession(request("/booking/abc", new Map()));
  assert.equal(open.status, 200);
});

test("入口：書き換えたトークンでは通さない", async () => {
  const good = await sign(claims(now() + 3600));
  const [head, , sig] = good.split(".");
  const forged = `${head}.${b64url(JSON.stringify({ ...claims(now() + 3600), sub: "x" }))}.${sig}`;
  const res = await updateSession(request("/tasks", await loggedIn(forged)));
  assert.equal(res.status, 307);
});

test("入口：期限切れなら取り直して、新しい Cookie を返す", async () => {
  freshToken = await sign(claims(now() + 3600));
  const jar = await loggedIn(await sign(claims(now() - 60)));
  reset();
  const res = await updateSession(request("/tasks", jar));
  assert.equal(res.status, 200);
  assert.equal(calls.refresh, 1);
  assert.match(res.headers.get("set-cookie") ?? "", /sb-testref-auth-token/);
});

test("公開鍵を取りに行けないときは「繋がらない」として扱う（未ログイン扱いで追い出さない）", async () => {
  // 別のプロジェクト（公開鍵をまだおぼえていない）で、取りに行けない状況を作る
  const jar = await loggedIn(await sign(claims(now() + 3600)));
  const value = jar.get("sb-testref-auth-token")!;
  const down = createServerClient("https://otherref.supabase.co", "sb_publishable_test", {
    cookies: { getAll: () => [{ name: "sb-otherref-auth-token", value }], setAll: () => {} },
  });
  jwksDown = true;
  try {
    const { user, error } = await verifiedUser(down);
    assert.equal(user, null);
    assert.ok(isOutage(error), `繋がらないと判定する: ${JSON.stringify(error)} ${String((error as Error)?.message)}`);
  } finally {
    jwksDown = false;
  }
});
