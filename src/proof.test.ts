// 3.28 — teta_get_proof passes through device signatures and .ots files
// (known-issues §6.8 finding 6). Fixture = live /proof shape for tetakta's
// demo media on 2026-12-12 (trimmed).
import { test } from "node:test";
import assert from "node:assert/strict";
import { formatProof, mediaFlags, signalSummary } from "./proof.js";
import type { VerificationProof } from "./client.js";

const ID = "eced734c-c3b7-459a-9df2-d772c1ee9211";
const DEMO = "ec3f627d-a865-4887-bba8-d50691d5a238";
const OTS = `https://api.tetapi.dev/api/v1/media/${DEMO}/proof.ots`;
const PROOF_URL = `https://api.tetapi.dev/api/v1/businesses/${ID}/proof`;

const live: VerificationProof = {
  registry_proof: { source: "", verified_at: "", data_hash: null },
  c2pa_proofs: [],
  device_signature_proofs: [
    { media_id: DEMO, content_hash: "sha256:f8b20a6296405ce47407d453f146a27ac1c07419438a429ea127eaea82c19b04" },
  ],
  bitcoin_proofs: [
    { media_id: "73644b58-fcd6-4ecf-8cd1-9aae02fd7cc7", bitcoin_block: 979862, ots_proof_url: "https://api.tetapi.dev/api/v1/media/73644b58-fcd6-4ecf-8cd1-9aae02fd7cc7/proof.ots" },
    { media_id: DEMO, bitcoin_block: 972609, ots_proof_url: OTS },
  ],
  proof_depth: { ots_status: "confirmed", btc_timestamp_depth: 20125, c2pa_chain_length: 0, device_signature_count: 1, event_count: 9 },
};

test("device signature is listed with its own BTC block and .ots file", () => {
  const text = formatProof(ID, live, PROOF_URL);
  assert.match(text, /## Device Signatures \(1\)/);
  const section = text.split("## Device Signatures")[1].split("## Bitcoin")[0];
  assert.ok(section.includes(DEMO));
  assert.ok(section.includes("content_hash: sha256:f8b20a62"));
  assert.ok(section.includes("signature: verified (ECDSA P-256"));
  assert.ok(section.includes("bitcoin_block: #972609"));
  assert.ok(section.includes(`ots_file: ${OTS}`));
});

test("every bitcoin proof carries its ots_file, plus the self-check hint", () => {
  const text = formatProof(ID, live, PROOF_URL);
  assert.match(text, /## Bitcoin OpenTimestamps \(2\)/);
  assert.equal(text.split("ots_file: https://api.tetapi.dev/").length - 1, 3); // 1 device + 2 btc
  assert.match(text, /ots verify/);
  assert.match(text, /device_signature_count: 1/);
  assert.ok(text.endsWith(`Proof: ${PROOF_URL}`));
});

test("no C2PA claims: empty c2pa list prints nothing, c2pa_chain_length is not printed", () => {
  const text = formatProof(ID, live, PROOF_URL);
  assert.doesNotMatch(text, /c2pa/i);
});

test("a non-empty c2pa list is marked NOT verified", () => {
  const text = formatProof(ID, { ...live, c2pa_proofs: [{ media_id: "m", manifest_hash: "h", signer: "x" }] }, PROOF_URL);
  assert.match(text, /C2PA manifests \(1\) — recorded, NOT verified by TETA\+PI/);
});

test("private anchor (ots_proof_url null) and unanchored signature", () => {
  const text = formatProof(
    ID,
    {
      ...live,
      device_signature_proofs: [{ media_id: "unanchored", content_hash: "sha256:aa" }],
      bitcoin_proofs: [{ media_id: "priv", bitcoin_block: 1, ots_proof_url: null }],
    },
    PROOF_URL,
  );
  assert.match(text, /ots_file: \(not anchored yet\)/);
  assert.match(text, /ots_file: \(not public\)/);
  assert.doesNotMatch(text, /ots verify/); // no downloadable file, no hint
});

test("older api without device fields still formats", () => {
  const old = { ...live } as Partial<VerificationProof>;
  delete old.device_signature_proofs;
  const text = formatProof(ID, { ...old, proof_depth: { ots_status: null, btc_timestamp_depth: null, c2pa_chain_length: 0, event_count: 0 } } as VerificationProof, PROOF_URL);
  assert.match(text, /## Device Signatures \(0\)\n  \(none\)/);
  assert.match(text, /device_signature_count: 0/);
});

test("mediaFlags: device-signed + btc, never C2PA", () => {
  assert.deepEqual(mediaFlags({ device_signature_verified: true, bitcoin_confirmed: true, bitcoin_block: 972609 }), [
    "device-signed (paired Pi CAM, ECDSA P-256)",
    "BTC-confirmed block #972609",
  ]);
  assert.deepEqual(mediaFlags({ bitcoin_confirmed: false, bitcoin_block: null, c2pa_verified: true } as never), []);
});

test("signalSummary counts media, not blocks", () => {
  const blocks = [
    { media: [{ bitcoin_confirmed: true, device_signature_verified: false }] },
    { media: [] },
    { media: [{ bitcoin_confirmed: true, device_signature_verified: true }, { bitcoin_confirmed: false }] },
  ];
  assert.equal(signalSummary(blocks), "1 of 3 media device-signed · 2 of 3 anchored in Bitcoin");
});
