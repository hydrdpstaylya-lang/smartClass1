import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("all public copies and Vercel aliases redirect to the single Cloudflare SmartClass URL", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /canonicalHost = "smartclass-mirror\.pages\.dev"/);
  assert.match(html, /host\.endsWith\("\.vercel\.app"\)/);
  assert.match(html, /host\.endsWith\("\.pages\.dev"\)/);
  assert.match(html, /host\.endsWith\("\.github\.io"\)/);
  assert.match(html, /window\.location\.replace/);
  assert.match(html, /window\.location\.search/);
  assert.match(html, /window\.location\.hash/);
  assert.match(html, /rel="canonical" href="https:\/\/smartclass-mirror\.pages\.dev\//);
  assert.match(html, /property="og:url" content="https:\/\/smartclass-mirror\.pages\.dev\//);
});
