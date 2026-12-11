/**
 * DocWallet "escondido" no SindCopilot — cliente de servico (frente D 11/12/2026,
 * reconciliado na rodada 2 contra o contrato REAL da PR docwallet-backend #41,
 * branch draft/docwallet-tinindo-backend-p0p1, dw_service_api.py).
 *
 * CONTRATO REAL (backend ainda em draft; flag DOCWALLET_SERVICE_API_ENABLED=false
 * la = rotas 404): auth Bearer dwsk_<prefix>.<segredo> (produto vem da conta da
 * chave, SEM header X-DocWallet-Product); documento e assinatura sao chamadas
 * SEPARADAS (criar documento nao cria assinatura); quota e por CONTA do produto
 * (agregada, mes corrente), nao por workspace — o limite por condominio/plano
 * abaixo e pre-checagem local e precisa de medicao local antes de producao.
 * Detalhe completo em docs/DOCWALLET-ESCONDIDO.md.
 *
 * DESLIGADO por padrao: sem DOCWALLET_HIDDEN_ENABLED=true nenhuma rede.
 * Envs (server-only, nunca no browser):
 *   DOCWALLET_HIDDEN_ENABLED / DOCWALLET_BASE_URL / DOCWALLET_API_KEY /
 *   DOCWALLET_WEBHOOK_SECRET
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const DOCWALLET_PRODUCT = "sindcopilot" as const;

/** Limites mensais por plano de origem (por condominio): documentos /
 *  assin. eletronicas / assin. ICP. Custo Lacuna R$ 0,50/ICP. */
export const DOCWALLET_PLAN_LIMITS = {
  starter: { documents: 200, electronicSignatures: 10, icpSignatures: 3 },
  pro: { documents: 1000, electronicSignatures: 40, icpSignatures: 12 },
  scale: { documents: 5000, electronicSignatures: 150, icpSignatures: 40 },
} as const;

export type DocWalletPlanCode = keyof typeof DOCWALLET_PLAN_LIMITS;
export type DocWalletUsage = { documents: number; electronicSignatures: number; icpSignatures: number };
export type DocWalletParty = { name: string; email?: string; phone?: string };

export class DocWalletHiddenError extends Error {
  code: string;
  status?: number;
  limit?: { kind: string; limit: number | null; used: number };
  quota?: DocWalletQuotaDetail;
  constructor(code: string, message: string, extra: { status?: number; limit?: DocWalletHiddenError["limit"]; quota?: DocWalletQuotaDetail } = {}) {
    super(message); this.name = "DocWalletHiddenError"; this.code = code;
    this.status = extra.status; this.limit = extra.limit; this.quota = extra.quota;
  }
}

type Env = Record<string, string | undefined>;
type FetchFn = typeof fetch;

export function docWalletHiddenEnabled(env: Env = process.env): boolean {
  return env.DOCWALLET_HIDDEN_ENABLED === "true";
}
export function docWalletHiddenConfigured(env: Env = process.env): boolean {
  return Boolean(env.DOCWALLET_BASE_URL && env.DOCWALLET_API_KEY);
}

/** Pre-checagem local por condominio/plano. Backend so impoe teto agregado
 *  da conta do produto (402 service_quota); sem medicao local persistida
 *  isto nao substitui quota por workspace. */
export function checkDocWalletQuota(
  plan: DocWalletPlanCode, usage: DocWalletUsage,
  kind: "document" | "electronic" | "icp",
): { allowed: boolean; limit: number; used: number; warn80: boolean } {
  const limits = DOCWALLET_PLAN_LIMITS[plan];
  const limit = kind === "document" ? limits.documents
    : kind === "electronic" ? limits.electronicSignatures : limits.icpSignatures;
  const used = kind === "document" ? usage.documents
    : kind === "electronic" ? usage.electronicSignatures : usage.icpSignatures;
  return { allowed: used < limit, limit, used, warn80: limit > 0 && used / limit >= 0.8 };
}

/** Idempotency-Key do backend: max 180 chars, unica por conta. Workspace
 *  entra na chave (backend ignora workspace_ref); longa demais vira hash. */
/** Rodada 3 (contrato novo #41): workspace_ref estavel, prefixado pelo
 *  produto, derivado SO da sessao no servidor (id interno do profissional/
 *  condominio/usuario/organizacao). Nunca e-mail/CPF/nome, nunca do corpo
 *  livre do browser. workspace_limits sai da tabela do plano de origem
 *  (planCode resolvido no servidor), nunca de limites enviados pelo cliente. */
export type DocWalletWorkspaceLimits = { documents: number; electronic_signatures: number; icp_signatures: number };
export type DocWalletQuotaDetail = {
  scope: "workspace" | "account"; metric: string;
  limit: number | null; used: number; workspaceRef?: string; period?: string;
};
export function docWalletWorkspaceRef(internalId: string | number): string {
  const id = String(internalId ?? "").trim();
  if (!id || id.length > 120 || /[@\s]/.test(id))
    throw new DocWalletHiddenError("validation", "workspace invalido (use id interno da sessao, sem PII).");
  return id.startsWith(`${DOCWALLET_PRODUCT}:`) ? id : `${DOCWALLET_PRODUCT}:${id}`;
}
export function workspaceLimitsForPlan(plan: DocWalletPlanCode): DocWalletWorkspaceLimits {
  const l = DOCWALLET_PLAN_LIMITS[plan];
  if (!l) throw new DocWalletHiddenError("validation", "Plano sem franquia de documentos.");
  return { documents: l.documents, electronic_signatures: l.electronicSignatures, icp_signatures: l.icpSignatures };
}
const QUOTA_METRIC_LABEL: Record<string, string> = {
  documents: "documentos", electronic_signatures: "assinaturas eletronicas",
  signatures: "assinaturas eletronicas", icp_signatures: "assinaturas ICP-Brasil", icp: "assinaturas ICP-Brasil",
};
/** 402 novo {scope,metric,limit,used,workspace_ref,period} (+ legado limit{kind}). */
export function parseDocWalletQuota(body: any): DocWalletQuotaDetail {
  const legacy = body?.limit && typeof body.limit === "object" ? body.limit : {};
  return {
    scope: body?.scope === "account" ? "account" : "workspace",
    metric: String(body?.metric ?? legacy.kind ?? "documents"),
    limit: body?.limit != null && typeof body.limit !== "object" ? Number(body.limit)
      : legacy.limit != null ? Number(legacy.limit) : null,
    used: Number(body?.used ?? legacy.used ?? 0),
    workspaceRef: body?.workspace_ref ? String(body.workspace_ref) : undefined,
    period: body?.period ? String(body.period) : undefined,
  };
}
export function docWalletQuotaMessage(q: DocWalletQuotaDetail): string {
  const label = QUOTA_METRIC_LABEL[q.metric] ?? q.metric;
  const frac = q.limit != null ? ` (${q.used}/${q.limit} neste mes)` : "";
  return q.scope === "account"
    ? `Limite geral do servico de ${label} atingido${frac}. Tente novamente no proximo periodo ou fale com o suporte.`
    : `Franquia mensal do seu plano acabou para ${label}${frac}. Aguarde o proximo mes ou faca upgrade do plano.`;
}
/** Dedupe idempotente de webhook: store.claim(eventId) persiste (insert com
 *  unique) e retorna true so na 1a vez; replay retorna false e NAO reprocessa
 *  (receiver responde 200). Se o handler falhar, release (se houver) libera
 *  p/ o retry do emissor reprocessar. */
export type DocWalletWebhookStore = {
  claim: (eventId: string) => Promise<boolean>;
  release?: (eventId: string) => Promise<void>;
};
export async function processDocWalletWebhookOnce(
  eventId: string, store: DocWalletWebhookStore, handler: () => Promise<unknown>,
): Promise<{ duplicate: boolean; result?: unknown }> {
  if (!(await store.claim(eventId))) return { duplicate: true };
  try { return { duplicate: false, result: await handler() }; }
  catch (e) { await store.release?.(eventId).catch(() => {}); throw e; }
}

export function docWalletIdempotencyKey(workspaceRef: string, externalRef: string, kind = "sig"): string {
  const raw = `${DOCWALLET_PRODUCT}:${workspaceRef}:${kind}:${externalRef}`;
  if (raw.length <= 180) return raw;
  return `${DOCWALLET_PRODUCT}:${createHash("sha256").update(raw).digest("hex")}`;
}

function requireEnabledConfigured(env: Env) {
  if (!docWalletHiddenEnabled(env))
    throw new DocWalletHiddenError("disabled", "Documentos/assinaturas ainda nao habilitados neste produto.");
  if (!docWalletHiddenConfigured(env))
    throw new DocWalletHiddenError("not_configured", "Integracao de documentos nao configurada.");
  return String(env.DOCWALLET_BASE_URL).replace(/\/$/, "");
}

async function serviceRequest(
  path: string, init: { method: string; body?: unknown; idempotencyKey?: string },
  opts: { env?: Env; fetchFn?: FetchFn },
): Promise<any> {
  const env = opts.env ?? process.env;
  const base = requireEnabledConfigured(env);
  const fetchFn = opts.fetchFn ?? fetch;
  let res: Response;
  try {
    res = await fetchFn(`${base}${path}`, {
      method: init.method,
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${env.DOCWALLET_API_KEY}`,
        ...(init.idempotencyKey ? { "idempotency-key": init.idempotencyKey } : {}),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new DocWalletHiddenError("upstream", "Nao foi possivel falar com o servico de documentos.");
  }
  const body: any = await res.json().catch(() => ({}));
  if (res.ok && body?.success !== false) return body;
  const backendError = typeof body?.error === "string" ? body.error : "";
  // Erros reais do backend: {success:false,error} (+code/limit no 402).
  if (res.status === 402 && body?.code === "service_quota") {
    const quota = parseDocWalletQuota(body);
    throw new DocWalletHiddenError("quota_exceeded", docWalletQuotaMessage(quota), { status: 402, limit: body.limit, quota });
  }
  if (res.status === 401) throw new DocWalletHiddenError("auth", "Chave de servico invalida ou expirada.", { status: 401 });
  if (res.status === 403) throw new DocWalletHiddenError("forbidden", backendError || "Chave sem permissao para esta operacao.", { status: 403 });
  if (res.status === 404) throw new DocWalletHiddenError("not_found", "Recurso nao encontrado (ou servico desligado no backend).", { status: 404 });
  if (res.status === 409) throw new DocWalletHiddenError("idempotency_conflict", "Mesma referencia ja usada com outro conteudo.", { status: 409 });
  if (res.status === 413) throw new DocWalletHiddenError("too_large", "Documento maior que 25 MB.", { status: 413 });
  if (res.status === 400) throw new DocWalletHiddenError("validation", backendError || "Dados invalidos.", { status: 400 });
  throw new DocWalletHiddenError("upstream", `Servico de documentos respondeu ${res.status}.`, { status: res.status });
}

function validateContent(input: { contentText?: string; pdfBase64?: string }, what: string) {
  const hasText = Boolean(input.contentText?.trim());
  const hasPdf = Boolean(input.pdfBase64);
  if (hasText === hasPdf)
    throw new DocWalletHiddenError("validation", `Informe exatamente um de texto ou PDF para ${what}.`);
}

export type CreateDocumentInput = {
  externalRef: string; workspaceRef: string; title: string;
  /** Plano resolvido no servidor (entitlement); limites derivados da tabela. */
  planCode: DocWalletPlanCode;
  contentText?: string; pdfBase64?: string; filename?: string;
};

/** POST /api/service/v1/documents — so guarda o documento, NAO assina.
 *  201 {success,document:{id,title,filename,sha256,sizeBytes,externalRef}} */
export async function createDocWalletDocument(
  input: CreateDocumentInput, opts: { env?: Env; fetchFn?: FetchFn } = {},
) {
  validateContent(input, "o documento");
  const externalRef = `${input.workspaceRef}:${input.externalRef}`;
  const body = await serviceRequest("/api/service/v1/documents", {
    method: "POST",
    idempotencyKey: docWalletIdempotencyKey(input.workspaceRef, input.externalRef, "doc"),
    body: {
      title: input.title, external_ref: externalRef,
      workspace_ref: docWalletWorkspaceRef(input.workspaceRef),
      workspace_limits: workspaceLimitsForPlan(input.planCode),
      ...(input.pdfBase64
        ? { pdf_base64: input.pdfBase64, filename: input.filename || "documento.pdf" }
        : { content_text: input.contentText, filename: input.filename || "documento.txt" }),
    },
  }, opts);
  const d = body.document ?? {};
  return {
    documentId: String(d.id ?? ""), title: String(d.title ?? input.title),
    filename: String(d.filename ?? ""), sha256: String(d.sha256 ?? ""),
    sizeBytes: Number(d.sizeBytes ?? 0), externalRef: String(d.externalRef ?? externalRef),
  };
}

export type CreateSignatureInput = {
  externalRef: string; workspaceRef: string; title: string;
  planCode: DocWalletPlanCode;
  contentText?: string; pdfBase64?: string; filename?: string;
  parties: DocWalletParty[]; signatureMode: "electronic" | "icp";
};

/** POST /api/service/v1/signatures — texto (content) ou PDF real (pdf_base64).
 *  201 {success,signature:{id,title,status,mode,source:{kind},parties[{id,name,email,url}]}} */
export async function createDocWalletSignature(
  input: CreateSignatureInput, opts: { env?: Env; fetchFn?: FetchFn } = {},
) {
  validateContent(input, "a assinatura");
  if (input.signatureMode === "icp" && !input.pdfBase64)
    throw new DocWalletHiddenError("validation", "Assinatura ICP-Brasil exige o PDF original (pdf_base64); texto so vai na eletronica.");
  const parties = (input.parties ?? [])
    .map((p) => ({ name: String(p.name ?? "").trim(), email: String(p.email ?? "").trim().toLowerCase(), phone: String(p.phone ?? "").trim() }))
    .filter((p) => p.name && (p.email || p.phone));
  if (!parties.length)
    throw new DocWalletHiddenError("validation", "Informe pelo menos uma parte com nome e e-mail ou telefone.");
  const env = opts.env ?? process.env;
  const base = requireEnabledConfigured(env);
  const body = await serviceRequest("/api/service/v1/signatures", {
    method: "POST",
    idempotencyKey: docWalletIdempotencyKey(input.workspaceRef, input.externalRef),
    body: {
      title: input.title, signature_mode: input.signatureMode,
      workspace_ref: docWalletWorkspaceRef(input.workspaceRef),
      workspace_limits: workspaceLimitsForPlan(input.planCode),
      parties: parties.map((p) => ({ name: p.name, email: p.email, ...(p.phone ? { phone: p.phone } : {}) })),
      ...(input.pdfBase64
        ? { pdf_base64: input.pdfBase64, filename: input.filename || "documento.pdf" }
        : { content: input.contentText }),
    },
  }, opts);
  const s = body.signature ?? {};
  return {
    signatureId: String(s.id ?? ""), title: String(s.title ?? input.title),
    status: String(s.status ?? "pending"), mode: String(s.mode ?? input.signatureMode),
    sourceKind: String(s.source?.kind ?? (input.pdfBase64 ? "uploaded_pdf" : "text_fallback")),
    externalRef: `${input.workspaceRef}:${input.externalRef}`,
    parties: (Array.isArray(s.parties) ? s.parties : []).map((p: any) => ({
      id: String(p.id ?? ""), name: String(p.name ?? ""), email: String(p.email ?? ""),
      signUrl: p.url ? `${base}${String(p.url).startsWith("/") ? "" : "/"}${p.url}` : "",
    })),
  };
}

export async function getDocWalletDocument(documentId: string, opts: { env?: Env; fetchFn?: FetchFn } = {}) {
  const body = await serviceRequest(`/api/service/v1/documents/${encodeURIComponent(documentId)}`, { method: "GET" }, opts);
  return body.document;
}

export async function getDocWalletSignature(signatureId: string, opts: { env?: Env; fetchFn?: FetchFn } = {}) {
  const body = await serviceRequest(`/api/service/v1/signatures/${encodeURIComponent(signatureId)}`, { method: "GET" }, opts);
  return body.signature;
}

/** GET /api/service/v1/usage?workspace_ref=&period=YYYY-MM (rodada 3). */
export async function getDocWalletUsage(opts: { env?: Env; fetchFn?: FetchFn; workspaceRef?: string; period?: string } = {}) {
  const q = new URLSearchParams();
  if (opts.workspaceRef) q.set("workspace_ref", docWalletWorkspaceRef(opts.workspaceRef));
  if (opts.period) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(opts.period))
      throw new DocWalletHiddenError("validation", "period deve ser YYYY-MM.");
    q.set("period", opts.period);
  }
  const body = await serviceRequest(`/api/service/v1/usage${q.size ? `?${q}` : ""}`, { method: "GET" }, opts);
  return {
    product: String(body.product ?? DOCWALLET_PRODUCT),
    originPlan: String(body.originPlan ?? ""), period: String(body.period ?? ""),
    usage: body.usage ?? {}, quotas: body.quotas ?? {},
  };
}

/** Webhook real: unico evento hoje e signature.completed, header
 *  X-DocWallet-Signature: t=<unix>,v1=<HMAC-SHA256 de "t.rawBody"> com o
 *  segredo derivado entregue na criacao da conta; janela de 5 min. */
export function verifyDocWalletWebhook(
  rawBody: string, header: string | null | undefined, secret: string | undefined,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): boolean {
  if (!header || !secret) return false;
  const parts = Object.fromEntries(header.split(",").map((s) => s.trim().split("=", 2)));
  const t = Number(parts.t); const v1 = parts.v1 ?? "";
  if (!Number.isFinite(t) || Math.abs(nowSeconds - t) > 300 || !/^[0-9a-f]{64}$/.test(v1)) return false;
  const expected = createHmac("sha256", secret).update(`${t}.${rawBody}`).digest("hex");
  return timingSafeEqual(Buffer.from(expected), Buffer.from(v1));
}

export type DocWalletWebhookEvent = {
  eventId: string; type: string; product: string;
  signature: { id: string; title: string; status: string; finalHash: string | null; completedAt: string | null };
};

/** Parse apos verificar HMAC. Dedupe pelo eventId (entrega com retry). */
export function parseDocWalletWebhook(rawBody: string): DocWalletWebhookEvent | null {
  try {
    const b = JSON.parse(rawBody);
    if (b?.type !== "signature.completed" || !b?.eventId || !b?.signature?.id) return null;
    return {
      eventId: String(b.eventId), type: b.type, product: String(b.product ?? ""),
      signature: {
        id: String(b.signature.id), title: String(b.signature.title ?? ""),
        status: String(b.signature.status ?? "completed"),
        finalHash: b.signature.finalHash ?? null, completedAt: b.signature.completedAt ?? null,
      },
    };
  } catch { return null; }
}

/**
 * Caminho existente via NexOffice (signature-docwallet.ts, desligado) intocado.
 * Ligar um caminho so, nunca os dois p/ o mesmo condominio (quota duplicada).
 */
export function resolveSindDocWalletPath(env: Record<string, string | undefined> = process.env):
  "direct_api_key" | "nexoffice_existing" | "off" {
  if (docWalletHiddenEnabled(env) && docWalletHiddenConfigured(env)) return "direct_api_key";
  if (env.NEXOFFICE_BASE_URL && env.NEXOFFICE_INTERNAL_KEY) return "nexoffice_existing";
  return "off";
}
