/**
 * Downloads the MobileNet v2 model weights into data/models/mobilenet-v2/
 * so AI product-photo identification works without a CDN at runtime.
 * Optional: without this, the app downloads the model from the TF.js CDN
 * on first use (needs internet once).
 */
import fs from "node:fs";
import path from "node:path";

const BASE = "https://storage.googleapis.com/tfjs-models/savedmodel/mobilenet_v2_1.0_224";
const outDir = path.resolve(process.cwd(), "data", "models", "mobilenet-v2");
fs.mkdirSync(outDir, { recursive: true });

const modelJson = await (await fetch(`${BASE}/model.json`)).json();
fs.writeFileSync(path.join(outDir, "model.json"), JSON.stringify(modelJson));
const shards = new Set();
for (const group of modelJson.weightsManifest ?? []) {
  for (const shard of group.paths ?? []) shards.add(shard);
}
for (const shard of shards) {
  const res = await fetch(`${BASE}/${shard}`);
  if (!res.ok) throw new Error(`Failed to download ${shard}: ${res.status}`);
  fs.writeFileSync(path.join(outDir, shard), Buffer.from(await res.arrayBuffer()));
  console.log(`Downloaded ${shard}`);
}
console.log(`MobileNet v2 model saved to ${outDir} (${shards.size} weight files).`);
