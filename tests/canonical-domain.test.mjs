import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("non-canonical hosted copies and preview aliases redirect to the one official SmartClass URL", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /canonicalHost = "smart-class1\.vercel\.app"/);
  assert.match(html, /host\.endsWith\("\.vercel\.app"\)/);
  assert.match(html, /host\.endsWith\("\.pages\.dev"\)/);
  assert.match(html, /host\.endsWith\("\.github\.io"\)/);
  assert.match(html, /window\.location\.replace/);
  assert.match(html, /window\.location\.search/);
  assert.match(html, /window\.location\.hash/);
});
