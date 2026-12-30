import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { onRequest } from "../functions/api/[[path]].js";

test("Cloudflare API gateway forwards same-origin requests to Vercel safely", async () => {
  const originalFetch = globalThis.fetch;
  let observed;
  globalThis.fetch = async (request) => {
    observed = request;
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        "Set-Cookie": "sc_session=test; HttpOnly; Secure; SameSite=Lax; Path=/"
      }
    });
  };

  try {
    const request = new Request(
      "https://smartclass-preview.pages.dev/api/teacher-exams/generate?count=12",
      {
        method: "POST",
        headers: {
          "Origin": "https://smartclass-preview.pages.dev",
          "Sec-Fetch-Site": "same-origin",
          "Content-Type": "application/json",
          "Cookie": "sc_session=abc123",
          "X-Forwarded-Host": "attacker.example"
        },
        body: JSON.stringify({ count: 12 })
      }
    );

    const response = await onRequest({ request });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true });
    assert.equal(response.headers.get("set-cookie")?.startsWith("sc_session=test"), true);

    assert.ok(observed instanceof Request);
    const target = new URL(observed.url);
    assert.equal(target.origin, "https://smart-class1.vercel.app");
    assert.equal(target.pathname, "/api/teacher-exams/generate");
    assert.equal(target.searchParams.get("count"), "12");
    assert.equal(observed.method, "POST");
    assert.equal(observed.headers.get("origin"), null);
    assert.equal(observed.headers.get("x-forwarded-host"), null);
    assert.equal(observed.headers.get("cookie"), "sc_session=abc123");
    assert.equal(observed.headers.get("sec-fetch-site"), "same-origin");
    assert.deepEqual(JSON.parse(await observed.clone().text()), { count: 12 });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Cloudflare API gateway rejects a foreign Origin before forwarding", async () => {
  const originalFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => {
    called = true;
    return new Response("unexpected");
  };

  try {
    const request = new Request("https://smartclass-preview.pages.dev/api/health", {
      headers: {
        "Origin": "https://evil.example",
        "Sec-Fetch-Site": "cross-site"
      }
    });
    const response = await onRequest({ request });
    assert.equal(response.status, 403);
    assert.equal(called, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Cloudflare Pages invokes Functions only for API routes", async () => {
  const raw = await readFile(new URL("../public/_routes.json", import.meta.url), "utf8");
  const routes = JSON.parse(raw);
  assert.equal(routes.version, 1);
  assert.deepEqual(routes.include, ["/api/*"]);
  assert.deepEqual(routes.exclude, []);
});
