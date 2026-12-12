// 3.28 — what an agent sees about a media row's proof (known-issues §6.8 #6).
//
// Two facts are real and independently checkable:
//   - device signature: the api verified an ECDSA P-256 signature over the
//     capture's SHA-256 with the paired Pi CAM's registered public key
//     (api 1.29, Pi CAM 14.12). Exposed as `device_signature_verified` per
//     media and `device_signature_proofs` on /businesses/{id}/proof.
//   - Bitcoin anchor: the hash is in a Bitcoin block; the api serves the
//     detached OpenTimestamps file at `ots_proof_url` (api 1.34), which an
//     agent can download and check with `ots verify` without trusting us.
// `c2pa_verified` is NOT one: it is gated off server-side (S-26) and has
// never proven anything, so no tool labels media "C2PA-signed" any more
// (same decision as web 3.26).
//
// Pure module (no network, no SDK) so the formatting is unit-tested in
// proof.test.ts.

import type { AgentMedia, VerificationProof } from "./client.js";

// Flags for one media row in the profile-style tools
// (teta_verify_entity, teta_verify_claim, teta_get_profile).
export function mediaFlags(m: Pick<AgentMedia, "device_signature_verified" | "bitcoin_confirmed" | "bitcoin_block">): string[] {
  const flags: string[] = [];
  if (m.device_signature_verified === true) flags.push("device-signed (paired Pi CAM, ECDSA P-256)");
  if (m.bitcoin_confirmed) flags.push(`BTC-confirmed block #${m.bitcoin_block ?? "?"}`);
  return flags;
}

// One line an agent can quote: how many media rows carry each signal.
export function signalSummary(blocks: Array<{ media: Array<Pick<AgentMedia, "device_signature_verified" | "bitcoin_confirmed">> }>): string {
  const media = blocks.flatMap((b) => b.media ?? []);
  const signed = media.filter((m) => m.device_signature_verified === true).length;
  const anchored = media.filter((m) => m.bitcoin_confirmed).length;
  return `${signed} of ${media.length} media device-signed · ${anchored} of ${media.length} anchored in Bitcoin`;
}

// Full text of teta_get_proof. `proofUrl` is the public /proof URL.
export function formatProof(id: string, proof: VerificationProof, proofUrl: string): string {
  const devices = proof.device_signature_proofs ?? [];
  const btc = proof.bitcoin_proofs ?? [];
  const c2pa = proof.c2pa_proofs ?? [];
  const btcById = new Map(btc.map((p) => [p.media_id, p]));

  const regLines = [
    `  source: ${proof.registry_proof?.source || "(none)"}`,
    proof.registry_proof?.verified_at ? `  verified_at: ${proof.registry_proof.verified_at}` : null,
    proof.registry_proof?.data_hash ? `  hash: ${proof.registry_proof.data_hash}` : null,
  ].filter(Boolean) as string[];

  // Device signatures, each joined to its Bitcoin anchor + .ots file when
  // the same media row has one — that pair is the full capture proof.
  const deviceLines =
    devices.length > 0
      ? devices.map((p) => {
          const anchor = btcById.get(p.media_id);
          return (
            `  ${p.media_id}\n    content_hash: ${p.content_hash}\n    signature: verified (ECDSA P-256, paired Pi CAM key)` +
            (anchor?.bitcoin_block ? `\n    bitcoin_block: #${anchor.bitcoin_block}` : "") +
            (anchor ? `\n    ots_file: ${anchor.ots_proof_url ?? "(not public)"}` : "\n    ots_file: (not anchored yet)")
          );
        })
      : ["  (none)"];

  const btcLines =
    btc.length > 0
      ? btc.map(
          (p) =>
            `  ${p.media_id}` +
            (p.bitcoin_block ? `\n    block: #${p.bitcoin_block}` : "") +
            `\n    ots_file: ${p.ots_proof_url ?? "(not public)"}`
        )
      : ["  (none)"];

  const depth = proof.proof_depth ?? ({} as Partial<VerificationProof["proof_depth"]>);
  const deviceCount = depth.device_signature_count ?? devices.length;
  const depthLines = [
    `  ots_status: ${depth.ots_status ?? "(no events)"}`,
    `  btc_timestamp_depth: ${
      depth.btc_timestamp_depth != null ? `${depth.btc_timestamp_depth} blocks` : "(not confirmed)"
    }`,
    `  device_signature_count: ${deviceCount}`,
    `  event_count: ${depth.event_count ?? 0}`,
  ];

  const lines = [
    `# Cryptographic Proof — ${id}`,
    "",
    "## Proof Depth",
    ...depthLines,
    "",
    "## Registry Attestation",
    ...regLines,
    "",
    `## Device Signatures (${devices.length})`,
    ...deviceLines,
    "",
    `## Bitcoin OpenTimestamps (${btc.length})`,
    ...btcLines,
  ];
  if (btc.some((p) => p.ots_proof_url)) {
    lines.push("  Check any anchor yourself: download its ots_file and run `ots verify -d <sha256> <file>`.");
  }
  // The api still returns this list; C2PA verification is switched off
  // server-side (S-26), so it is only shown when non-empty and never called
  // verified.
  if (c2pa.length > 0) {
    lines.push(
      "",
      `## C2PA manifests (${c2pa.length}) — recorded, NOT verified by TETA+PI`,
      ...c2pa.map((p) => `  ${p.media_id}\n    manifest_hash: ${p.manifest_hash}`)
    );
  }
  lines.push("", `Proof: ${proofUrl}`);
  return lines.join("\n");
}
