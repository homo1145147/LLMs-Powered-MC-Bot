// Minimal mcpfabric bridge client: node mc-bridge.mjs <method> [paramsJson]
import fs from "node:fs";
import path from "node:path";

const bridgeFile = path.join(process.env.USERPROFILE || process.env.HOME || ".", ".mcpfabric", "bridge.json");
const bridge = JSON.parse(fs.readFileSync(bridgeFile, "utf8"));
const method = process.argv[2];
if (!method) {
  console.error("usage: node mc-bridge.mjs <method> [paramsJson]");
  process.exit(2);
}
const params = process.argv[3] ? JSON.parse(process.argv[3]) : {};

const res = await fetch(`${bridge.url}/rpc`, {
  method: "POST",
  headers: {
    "content-type": "application/json",
    authorization: `Bearer ${bridge.token}`,
  },
  body: JSON.stringify({ method, params }),
});
const text = await res.text();
console.log(text);
