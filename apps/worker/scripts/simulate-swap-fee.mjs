const [api, taker, mint, sizeUsd, feeAta, ...watch] = process.argv.slice(2);
const RPC = "https://api.mainnet-beta.solana.com";

async function rpc(method, params) {
  const res = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const json = await res.json();
  if (json.error) throw new Error(`${method}: ${JSON.stringify(json.error)}`);
  return json.result;
}

const res = await fetch(`${api}/swap/build`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mint, sizeUsd: Number(sizeUsd), userPublicKey: taker }) });
const body = await res.json();
if (!res.ok) { console.log("build failed", res.status, body); process.exit(1); }
console.log("quote", JSON.stringify(body.quote));

const accounts = [feeAta, ...watch];
const pre = await rpc("getMultipleAccounts", [accounts, { encoding: "jsonParsed" }]);
const sim = await rpc("simulateTransaction", [body.transaction, { encoding: "base64", sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed", accounts: { encoding: "jsonParsed", addresses: accounts } }]);
console.log("simulation err", JSON.stringify(sim.value.err), "units", sim.value.unitsConsumed);
if (sim.value.err) console.log((sim.value.logs ?? []).slice(-15).join("\n"));
const amt = (a) => (a?.data?.parsed?.info?.tokenAmount?.amount ?? (a ? `lamports:${a.lamports}` : "none"));
accounts.forEach((a, i) => console.log(a, "pre", amt(pre.value[i]), "post", amt(sim.value.accounts?.[i])));
const fee = BigInt(sim.value.accounts?.[0]?.data?.parsed?.info?.tokenAmount?.amount ?? 0) - BigInt(pre.value[0]?.data?.parsed?.info?.tokenAmount?.amount ?? 0);
console.log("fee received lamports", fee.toString(), "of input", body.quote.inAmount, "=", (Number(fee) / Number(body.quote.inAmount) * 10000).toFixed(2), "bps");
