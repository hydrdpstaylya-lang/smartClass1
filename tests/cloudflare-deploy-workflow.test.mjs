import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Cloudflare Pages workflow deploys the mirror from main using repository secrets", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/cloudflare-pages-deploy.yml", import.meta.url),
    "utf8"
  );
  assert.match(workflow, /branches:\s*\n\s*- main/);
  assert.match(workflow, /CLOUDFLARE_API_TOKEN/);
  assert.match(workflow, /CLOUDFLARE_ACCOUNT_ID/);
  assert.match(workflow, /smartclass-mirror/);
  assert.match(workflow, /pages deploy dist/);
  assert.match(workflow, /cloudflare\/wrangler-action@v4/);
  assert.match(workflow, /npm test/);
  assert.match(workflow, /npm run build/);
});
