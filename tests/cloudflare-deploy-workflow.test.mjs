import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Cloudflare Pages mirror publishing is disabled to keep one public SmartClass address", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/cloudflare-pages-deploy.yml", import.meta.url),
    "utf8"
  );
  assert.match(workflow, /workflow_dispatch/);
  assert.match(workflow, /Vercel is the single public SmartClass address/);
  assert.doesNotMatch(workflow, /pages deploy dist/);
  assert.doesNotMatch(workflow, /cloudflare\/wrangler-action/);
  assert.doesNotMatch(workflow, /CLOUDFLARE_API_TOKEN/);
  assert.doesNotMatch(workflow, /CLOUDFLARE_ACCOUNT_ID/);
});
