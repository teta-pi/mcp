const API_BASE = process.env.TETA_PI_API_URL ?? "http://localhost:8000/api/v1";

// Dedicated service account's pk_live_ key (see docs/decisions.md), attached
// only to the one call that needs it — /verify-endpoint requires
// `get_current_user` (added by the 1.7 SSRF fix; it doesn't check ownership,
// just "any active account"). Every other route MCP calls is unauthenticated
// by design, so this is scoped to verifyEndpoint() below, not sent globally.
const SERVICE_API_KEY = process.env.TETA_PI_SERVICE_API_KEY;

// Matches api/app/schemas/business.py :: BusinessSearchResult
export interface BusinessSearchResult {
  id: string;
  entity_type: "business" | "person" | "organization";
  name: string;
  slug: string;
  description: string | null;
  // The api's ONE canonical level (api/app/services/trust_level.py, 1.38) —
  // MCP only displays it, never derives one.
  verification_level: "none" | "registry" | "email" | "domain" | "partial" | "full" | "live";
  badges: string[];
  relevance_score: number;
  country: string | null;
  block_count: number;
  registry_id: string | null;
  registry_data: Record<string, unknown> | null;
  ai_categories: {
    industry?: string;
    sub_category?: string;
    claims?: string[];
    confidence?: number;
  } | null;
  agent_endpoint: string | null;
  agent_endpoint_verified: boolean;
}

// Matches api/app/schemas/business.py :: AgentBusinessProfile
// returned by GET /businesses/{id}/preview
export interface AgentBusinessProfile {
  id: string;
  name: string;
  description: string | null;
  registry: Record<string, unknown> | null;
  trust_level: string;
  blocks: AgentBlock[];
}

export interface AgentBlock {
  title: string;
  description: string | null;
  media: AgentMedia[];
}

export interface AgentMedia {
  type: string;
  // Gated off server-side (S-26); never rendered as a trust claim (3.28).
  c2pa_verified: boolean;
  c2pa_signer: string | null;
  content_hash?: string | null;
  device_upload?: boolean;
  // Real ECDSA P-256 check against the paired Pi CAM's key (api 1.29).
  device_signature_verified?: boolean;
  captured_at: string | null;
  bitcoin_confirmed: boolean;
  bitcoin_block: number | null;
}

// Matches GET /businesses/{id}/proof
export interface VerificationProof {
  registry_proof: {
    source: string;
    verified_at: string | null;
    data_hash: string | null;
  };
  c2pa_proofs: Array<{
    media_id: string;
    manifest_hash: string;
    signer: string | null;
  }>;
  // api 1.29: media rows whose device signature the api verified.
  device_signature_proofs?: Array<{
    media_id: string;
    content_hash: string;
  }>;
  bitcoin_proofs: Array<{
    media_id: string;
    bitcoin_block: number | null;
    // Detached .ots file (api 1.34); null when the caller may not fetch it
    // (1.34c, private block/entity).
    ots_proof_url: string | null;
  }>;
  // Proof depth from the Temporal Moat (verification_events) — lets agents set
  // their own trust threshold. Matches GET /businesses/{id}/proof :: proof_depth.
  proof_depth: {
    ots_status: "pending" | "anchored" | "confirmed" | null;
    btc_timestamp_depth: number | null;
    c2pa_chain_length: number;
    device_signature_count?: number;
    event_count: number;
  };
}

const API_TIMEOUT_MS = 15_000;

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const url = `${API_BASE}${path}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);
  try {
    // `...init` spreads first so an explicit `headers` below always wins and
    // gets to merge with the default — previously `...init` came last, so
    // any caller passing its own `headers` (as verifyEndpoint now does)
    // would silently clobber the Content-Type default instead of merging
    // with it. No existing caller set `init.headers` before this change, so
    // this doesn't alter any current request.
    const res = await fetch(url, {
      ...init,
      headers: { "Content-Type": "application/json", ...init?.headers },
      signal: controller.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => res.statusText);
      throw new Error(`API ${res.status}: ${text}`);
    }
    return (await res.json()) as T;
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error(`API request timed out after ${API_TIMEOUT_MS}ms: ${path}`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function searchBusinesses(params: {
  q: string;
  level?: string;
  country?: string;
  entity_type?: string;
  has_agent_endpoint?: boolean;
  limit?: number;
  offset?: number;
}): Promise<{ results: BusinessSearchResult[]; total: number }> {
  const qs = new URLSearchParams({ q: params.q });
  if (params.level && params.level !== "any") qs.set("level", params.level);
  if (params.country) qs.set("country", params.country);
  if (params.entity_type) qs.set("entity_type", params.entity_type);
  if (params.has_agent_endpoint != null) qs.set("has_agent_endpoint", String(params.has_agent_endpoint));
  if (params.limit) qs.set("limit", String(params.limit));
  if (params.offset) qs.set("offset", String(params.offset));

  const results = await apiFetch<BusinessSearchResult[]>(`/search?${qs}`);
  return { results, total: results.length };
}

export async function getBusinessProfile(id: string): Promise<AgentBusinessProfile> {
  return apiFetch<AgentBusinessProfile>(`/businesses/${id}/preview`);
}

export async function getVerificationProof(id: string): Promise<VerificationProof> {
  return apiFetch<VerificationProof>(`/businesses/${id}/proof`);
}

// ── New in architecture sync June 23 ─────────────────────────────────────────

export interface EndpointVerifyResult {
  endpoint: string;
  entity_id: string | null;
  is_active: boolean;
  belongs_to_entity: boolean;
  data_consistent: boolean;
  last_checked: string;
  verification_proof: string | null;
}

// Per-component TWIRA breakdown (α·T + β·I + γ·P), each 0–1
export interface TwiraBreakdown {
  score: number;
  t: number;
  i: number;
  p: number;
}

export interface IntentResolution {
  entity_id: string;
  entity_type: string;
  entity_name: string;
  relevance_score: number;
  verification_level: string;
  agent_endpoint: string | null;
  agent_endpoint_verified: boolean;
  country: string | null;
  registry_id: string | null;
  // Present on TWIRA-ranked results (absent on keyword-fallback results)
  twira: TwiraBreakdown | null;
  first_verified_at: string | null;
  proof_url: string | null;
}

export async function verifyEndpoint(params: {
  endpoint_url: string;
  entity_id?: string;
}): Promise<EndpointVerifyResult> {
  return apiFetch<EndpointVerifyResult>("/verify-endpoint", {
    method: "POST",
    headers: SERVICE_API_KEY ? { Authorization: `Bearer ${SERVICE_API_KEY}` } : undefined,
    body: JSON.stringify(params),
  });
}

export async function resolveIntent(params: {
  query: string;
  entity_types?: string[];
  min_trust?: number;
  verified_only?: boolean;
  has_agent_endpoint?: boolean;
}): Promise<{ query: string; results: IntentResolution[] }> {
  return apiFetch("/resolve-intent", {
    method: "POST",
    body: JSON.stringify(params),
  });
}
