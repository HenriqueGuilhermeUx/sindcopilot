import { Router, type NextFunction, type Request, type Response } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { resolveContextUser, type ContextUser } from "./core/context";
import { ENV } from "./core/env";
import { supabaseAdmin } from "./core/supabase";
import * as db from "./services/data";
import { sendEmail, escapeHtml } from "./services/email";
import { downloadDocument, signedUrl } from "./services/storage";
import {
  CONSENT_TEXT,
  CONSENT_VERSION,
  OTP_MAX_ATTEMPTS,
  OTP_MAX_SENDS,
  OTP_TTL_MS,
  ROLE_LABEL,
  SIGNER_ROLES,
  canSignNow,
  isValidCpf,
  maskEmail,
  newOtp,
  newSignerToken,
  nextSignersToNotify,
  onlyDigits,
  otpMatches,
  parseSignatureImage,
  requestStatusAfter,
  sha256,
  typedNameMatches,
  type SignerRole,
  type SignerState,
} from "./services/signature-logic";
import { buildManifestPdf } from "./services/signature-manifest";
import {
  cancelDocWalletRequest,
  createDocWalletRequest,
  docwalletModes,
  friendlyDocWalletError,
  getDocWalletRequest,
  requestStatusFromDocWallet,
  signerStatusFromDocWallet,
} from "./services/signature-docwallet";

type AuthRequest = Request & { signatureUser?: ContextUser };
class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }

const SIGNABLE_TYPES = ["ata", "contrato", "ordem_servico", "laudo", "recibo", "regimento", "convencao", "outro"];
const TOKEN_GRACE_DAYS = 30;

function sendError(res: Response, error: unknown) {
  const message = error instanceof Error ? error.message : "Erro inesperado";
  const status = error instanceof HttpError
    ? error.status
    : /não encontrad/i.test(message) ? 404 : /negado|somente leitura|permiss/i.test(message) ? 403 : 400;
  if (status >= 500) console.error("[Signatures]", error);
  return res.status(status).json({ error: message });
}

async function requireUser(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const user = await resolveContextUser(req);
    if (!user) return res.status(401).json({ error: "Sessão expirada. Entre novamente." });
    req.signatureUser = user;
    return next();
  } catch (error) {
    console.error("[Signatures auth]", error);
    return res.status(500).json({ error: "Não foi possível validar sua sessão." });
  }
}

const user = (req: AuthRequest) => req.signatureUser as ContextUser;
const access = (u: ContextUser) => u as db.Access;
const signLink = (token: string) => `${ENV.APP_URL.replace(/\/$/, "")}/assinar/${token}`;

async function logEvent(requestId: number, type: string, req: Request | null, signerId: number | null = null, details: Record<string, unknown> = {}) {
  const { error } = await supabaseAdmin.from("signature_events").insert({
    request_id: requestId,
    signer_id: signerId,
    type,
    ip: req?.ip || null,
    user_agent: req ? String(req.headers["user-agent"] || "").slice(0, 400) : null,
    details,
  });
  if (error) console.error("[Signature event]", error);
}

async function loadRequest(u: ContextUser, id: number, write = false) {
  const { data, error } = await supabaseAdmin
    .from("signature_requests")
    .select("*,condominiums(name),documents(title,file_key,file_name,mime_type)")
    .eq("id", id)
    .eq("user_id", u.accountOwnerId)
    .maybeSingle();
  if (error) throw new HttpError(500, error.message);
  if (!data) throw new HttpError(404, "Solicitação não encontrada");
  await db.assertCondominium(access(u), Number(data.condominium_id), write);
  return data as any;
}

async function loadSigners(requestId: number) {
  const { data, error } = await supabaseAdmin.from("signature_signers").select("*").eq("request_id", requestId).order("sign_order").order("id");
  if (error) throw new HttpError(500, error.message);
  return (data || []) as any[];
}

const toState = (s: any): SignerState => ({ id: Number(s.id), signOrder: Number(s.sign_order), status: s.status });

function publicSigner(s: any) {
  return {
    id: Number(s.id),
    name: s.name,
    email: s.email,
    phone: s.phone,
    role: s.role,
    roleLabel: ROLE_LABEL[s.role as SignerRole] || "Parte",
    signOrder: Number(s.sign_order),
    status: s.status,
    viewedAt: s.viewed_at,
    signedAt: s.signed_at,
    declinedAt: s.declined_at,
    declineReason: s.decline_reason,
  };
}

async function inviteEmail(request: any, signer: any, token: string, managerName: string, reminder = false) {
  const link = signLink(token);
  const condo = request.condominiums?.name || "condomínio";
  await sendEmail({
    to: signer.email,
    subject: `${reminder ? "Lembrete: " : ""}Assinatura pendente — ${request.title}`,
    html: `<p>Olá, ${escapeHtml(signer.name)}.</p>
<p>${escapeHtml(managerName)}, na gestão do <strong>${escapeHtml(condo)}</strong>, pediu a sua assinatura eletrônica em <strong>${escapeHtml(request.title)}</strong>.</p>
${request.message ? `<blockquote style="border-left:3px solid #ccc;padding-left:10px;color:#444">${escapeHtml(request.message)}</blockquote>` : ""}
<p><a href="${link}" style="display:inline-block;background:#0e7490;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none">Ler e assinar</a></p>
<p style="font-size:12px;color:#666">O link é pessoal. Para confirmar a sua identidade, enviaremos um código para este e-mail na hora de assinar. Prazo: ${new Date(request.expires_at).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}.</p>`,
  }).catch((error) => console.error("[Signature email]", error));
  return link;
}

/** Gera um novo token (o anterior deixa de valer) e envia o convite. */
async function issueLink(request: any, signer: any, managerName: string, req: Request | null, reminder = false) {
  const { token, tokenHash } = newSignerToken();
  const tokenExpiresAt = new Date(new Date(request.expires_at).getTime() + TOKEN_GRACE_DAYS * 86_400_000).toISOString();
  const { error } = await supabaseAdmin.from("signature_signers").update({ token_hash: tokenHash, token_expires_at: tokenExpiresAt, notified_at: new Date().toISOString() }).eq("id", signer.id);
  if (error) throw new HttpError(500, error.message);
  const link = await inviteEmail(request, signer, token, managerName, reminder);
  await logEvent(Number(request.id), reminder ? "reminded" : "sent", req, Number(signer.id));
  return link;
}

async function finalizeIfComplete(requestId: number, req: Request | null) {
  const { data: request } = await supabaseAdmin
    .from("signature_requests")
    .select("*,condominiums(name),users!signature_requests_user_id_fkey(name,email)")
    .eq("id", requestId)
    .maybeSingle();
  if (!request || request.status !== "pending") return;
  const signers = await loadSigners(requestId);
  const status = requestStatusAfter(signers.map(toState));
  if (status === "pending") {
    // Fluxo sequencial: avisa o próximo da fila.
    if (request.sequential) {
      const managerName = (request as any).users?.name || "A gestão do condomínio";
      for (const next of nextSignersToNotify(signers.map(toState), true)) {
        const signer = signers.find((s) => Number(s.id) === next.id);
        if (signer && signer.status === "pending" && !signer.notified_at) await issueLink(request, signer, managerName, null);
      }
    }
    return;
  }
  if (status === "declined") {
    const { data: won } = await supabaseAdmin.from("signature_requests").update({ status: "declined" }).eq("id", requestId).eq("status", "pending").select("id");
    if (!won?.length) return;
    const owner = (request as any).users;
    if (owner?.email) {
      const who = signers.find((s) => s.status === "declined");
      await sendEmail({
        to: owner.email,
        subject: `Assinatura recusada — ${request.title}`,
        html: `<p>${escapeHtml(who?.name || "Um signatário")} recusou a assinatura de <strong>${escapeHtml(request.title)}</strong>.</p>${who?.decline_reason ? `<p>Motivo: ${escapeHtml(who.decline_reason)}</p>` : ""}`,
      }).catch(() => undefined);
    }
    return;
  }
  const completedAt = new Date().toISOString();
  // Só quem efetivamente muda o status gera o manifesto e envia os e-mails (evita duplicidade).
  const { data: won } = await supabaseAdmin.from("signature_requests")
    .update({ status: "completed", completed_at: completedAt })
    .eq("id", requestId).eq("status", "pending").select("id");
  if (!won?.length) return;
  await logEvent(requestId, "completed", req);
  await generateManifest(requestId).catch((error) => console.error("[Signature manifest]", error));
  const owner = (request as any).users;
  const recipients = [owner?.email, ...signers.map((s) => s.email)].filter(Boolean) as string[];
  for (const to of Array.from(new Set(recipients))) {
    await sendEmail({
      to,
      subject: `Documento assinado por todos — ${request.title}`,
      html: `<p><strong>${escapeHtml(request.title)}</strong> foi assinado por todas as partes.</p><p>Quem assinou pode baixar o documento e o manifesto pelo mesmo link recebido no convite. O síndico encontra tudo em SindCopilot → Assinaturas.</p>`,
    }).catch(() => undefined);
  }
}

async function generateManifest(requestId: number) {
  const { data: request, error } = await supabaseAdmin
    .from("signature_requests")
    .select("*,condominiums(name),users!signature_requests_user_id_fkey(name)")
    .eq("id", requestId)
    .single();
  if (error || !request) throw new Error(error?.message || "Solicitação não encontrada");
  const signers = await loadSigners(requestId);
  const { data: events } = await supabaseAdmin.from("signature_events").select("*").eq("request_id", requestId).order("created_at");
  const nameById = new Map(signers.map((s) => [Number(s.id), s.name as string]));
  try {
    const pdf = buildManifestPdf({
      requestId,
      title: request.title,
      condominiumName: (request as any).condominiums?.name || "Condomínio",
      managerName: (request as any).users?.name || "Síndico(a)",
      documentFileName: request.document_file_name,
      documentSha256: request.document_sha256,
      createdAt: request.created_at,
      completedAt: request.completed_at || new Date().toISOString(),
      consentVersion: CONSENT_VERSION,
      consentText: CONSENT_TEXT,
      signers: signers.filter((s) => s.status === "signed").map((s) => ({
        name: s.name, email: s.email, role: s.role, signedAt: s.signed_at, signedCpf: s.signed_cpf,
        signedIp: s.signed_ip, signedUserAgent: s.signed_user_agent, otpVerifiedAt: s.otp_verified_at,
        signatureImage: s.signature_image, signatureImageSha256: s.signature_image_sha256,
      })),
      events: (events || []).map((e: any) => ({ type: e.type, at: e.created_at, who: e.signer_id ? nameById.get(Number(e.signer_id)) || null : null, ip: e.ip })),
    });
    const key = `${request.user_id}/${request.condominium_id}/assinaturas/manifesto-${requestId}-${Date.now()}.pdf`;
    const upload = await supabaseAdmin.storage.from(ENV.SUPABASE_STORAGE_BUCKET).upload(key, pdf, { contentType: "application/pdf", upsert: false });
    if (upload.error) throw new Error(upload.error.message);
    await supabaseAdmin.from("signature_requests").update({ manifest_file_key: key, manifest_sha256: sha256(pdf), manifest_status: "ready" }).eq("id", requestId);
  } catch (error) {
    await supabaseAdmin.from("signature_requests").update({ manifest_status: "failed" }).eq("id", requestId);
    throw error;
  }
}

const createSchema = z.object({
  documentId: z.number().int().positive(),
  title: z.string().trim().min(3).max(240).optional(),
  message: z.string().trim().max(2000).optional().nullable(),
  expiresInDays: z.number().int().min(1).max(90).default(15),
  sequential: z.boolean().default(false),
  signers: z.array(z.object({
    name: z.string().trim().min(3).max(200),
    email: z.string().trim().toLowerCase().email().max(320),
    phone: z.string().trim().max(30).optional().nullable(),
    cpf: z.string().trim().max(20).optional().nullable(),
    role: z.enum(SIGNER_ROLES).default("outro"),
    signOrder: z.number().int().min(1).max(50).optional(),
  })).min(1).max(20),
  /** sindcopilot = fluxo próprio; docwallet = DocWallet (eletrônica ou ICP-Brasil). */
  provider: z.enum(["sindcopilot", "docwallet"]).default("sindcopilot"),
  mode: z.enum(["electronic", "icp_brasil"]).default("electronic"),
  humanConfirmed: z.boolean().default(false),
});

const DOCWALLET_MIME = new Set(["application/pdf", "image/png", "image/jpeg"]);

function sendDocWalletError(res: Response, error: any) {
  if (error instanceof HttpError) return sendError(res, error);
  const friendly = friendlyDocWalletError(error);
  console.error("[Signatures DocWallet]", error?.code || error?.message || error);
  return res.status(friendly.status).json({ error: friendly.message, needsConnection: friendly.needsConnection });
}

/** Busca o status na DocWallet e grava aqui (status do pedido e de cada signatário). */
async function syncDocWallet(req: Request, request: any) {
  if (request.provider !== "docwallet" || !request.external_signature_id) return null;
  if (!["pending"].includes(request.status)) return null;
  const sig = await getDocWalletRequest(req, String(request.external_signature_id));
  const signers = await loadSigners(Number(request.id));
  const byEmail = new Map(sig.parties.map((p) => [p.email, p]));
  for (const signer of signers) {
    const party = byEmail.get(String(signer.email).toLowerCase());
    if (!party) continue;
    const status = signerStatusFromDocWallet(party.status);
    if (status !== signer.status) {
      await supabaseAdmin.from("signature_signers").update({
        status,
        signed_at: status === "signed" ? party.signedAt || new Date().toISOString() : signer.signed_at,
        declined_at: status === "declined" ? new Date().toISOString() : signer.declined_at,
      }).eq("id", signer.id);
      if (status === "signed" || status === "declined") await logEvent(Number(request.id), status, null, Number(signer.id), { provider: "docwallet" });
    }
  }
  const next = requestStatusFromDocWallet(sig);
  const patch: Record<string, unknown> = { external_status: sig.icpStatus ? `${sig.status}/${sig.icpStatus}` : sig.status, external_synced_at: new Date().toISOString() };
  if (next !== request.status) {
    patch.status = next;
    if (next === "completed") patch.completed_at = new Date().toISOString();
    if (next === "cancelled") patch.cancelled_at = new Date().toISOString();
    await logEvent(Number(request.id), next, null, null, { provider: "docwallet" });
  }
  await supabaseAdmin.from("signature_requests").update(patch).eq("id", request.id);
  Object.assign(request, patch);
  return sig;
}

async function createViaDocWallet(req: AuthRequest, res: Response, u: ContextUser, input: z.infer<typeof createSchema>, document: any, bytes: Buffer) {
  const mimeType = String(document.mimeType || "application/pdf").toLowerCase();
  if (!DOCWALLET_MIME.has(mimeType)) throw new HttpError(400, "Para assinar pela DocWallet, o documento precisa ser PDF, JPG ou PNG.");
  if (input.mode === "icp_brasil" && !input.humanConfirmed) throw new HttpError(400, "Confirme que os signatários usarão certificado digital ICP-Brasil.");
  const title = input.title || document.title || document.fileName;
  let created;
  try {
    created = await createDocWalletRequest(req, {
      fileName: document.fileName || `${title}.pdf`,
      mimeType,
      bytes,
      title,
      parties: input.signers.map((s) => ({ name: s.name, email: s.email })),
      mode: input.mode,
      humanConfirmed: input.humanConfirmed,
    });
  } catch (error) { return sendDocWalletError(res, error); }

  const { data: request, error } = await supabaseAdmin.from("signature_requests").insert({
    user_id: u.accountOwnerId,
    condominium_id: document.condominiumId,
    document_id: input.documentId,
    created_by: u.id,
    title,
    message: input.message || null,
    sequential: false,
    document_sha256: sha256(bytes),
    document_file_name: document.fileName,
    expires_at: new Date(Date.now() + input.expiresInDays * 86_400_000).toISOString(),
    provider: "docwallet",
    signature_mode: input.mode,
    external_document_id: created.documentId,
    external_signature_id: created.signature.id,
    external_status: created.signature.status,
    external_synced_at: new Date().toISOString(),
  }).select("*").single();
  if (error || !request) throw new HttpError(500, error?.message || "A DocWallet criou a assinatura, mas não conseguimos registrar aqui. Avise o suporte.");
  await logEvent(Number(request.id), "created", req, null, { provider: "docwallet", mode: input.mode, documentSha256: request.document_sha256, signers: input.signers.length });

  // Signatários só para acompanhamento: o link e a evidência são da DocWallet (token local nunca é emitido).
  const rows = input.signers.map((s, index) => ({
    request_id: request.id,
    name: s.name,
    email: s.email,
    phone: s.phone || null,
    cpf: s.cpf ? onlyDigits(s.cpf) : null,
    role: s.role,
    sign_order: index + 1,
    token_hash: newSignerToken().tokenHash,
    token_expires_at: request.expires_at,
  }));
  const { data: signers, error: signersError } = await supabaseAdmin.from("signature_signers").insert(rows).select("*");
  if (signersError || !signers) throw new HttpError(500, signersError?.message || "Falha ao cadastrar signatários");
  const urlByEmail = new Map(created.signature.parties.map((p) => [p.email, p.url]));
  const links = signers.map((s: any) => ({ signerId: Number(s.id), name: s.name, phone: s.phone, link: urlByEmail.get(String(s.email).toLowerCase()) || null }));
  const label = input.mode === "icp_brasil" ? "ICP-Brasil" : "DocWallet";
  await db.createActivity(access(u), { condominiumId: document.condominiumId, type: "signature_requested", title: `Assinatura ${label} solicitada: "${title}"` });
  return res.status(201).json({ id: Number(request.id), links, provider: "docwallet", mode: input.mode, icpStatus: created.signature.icpStatus });
}

export const signaturesRouter = Router();

// Limite extra para rotas públicas (links de assinatura e códigos).
const publicLimiter = rateLimit({ windowMs: 60_000, limit: 40, standardHeaders: "draft-7", legacyHeaders: false });

/* ======================= Rotas públicas (signatário) ======================= */

async function signerByToken(token: string) {
  if (!/^[A-Za-z0-9_-]{30,80}$/.test(token)) throw new HttpError(404, "Link inválido ou expirado");
  const { data, error } = await supabaseAdmin
    .from("signature_signers")
    .select("*,signature_requests(*,condominiums(name),documents(file_key,mime_type),users!signature_requests_user_id_fkey(name))")
    .eq("token_hash", sha256(token))
    .maybeSingle();
  if (error) throw new HttpError(500, error.message);
  if (!data || new Date(data.token_expires_at).getTime() < Date.now()) throw new HttpError(404, "Link inválido ou expirado");
  return data as any;
}

function assertOpen(request: any) {
  if (request.status === "cancelled") throw new HttpError(410, "Esta solicitação foi cancelada pelo síndico.");
  if (request.status === "declined") throw new HttpError(410, "Esta solicitação foi encerrada porque uma das partes recusou.");
  if (request.status === "completed") throw new HttpError(409, "Este documento já foi assinado por todas as partes.");
  if (new Date(request.expires_at).getTime() < Date.now()) throw new HttpError(410, "O prazo para assinar terminou. Peça um novo link ao síndico.");
}

signaturesRouter.get("/public/:token", publicLimiter, async (req, res) => {
  try {
    const signer = await signerByToken(String(req.params.token));
    const request = signer.signature_requests;
    if (signer.status === "pending") {
      await supabaseAdmin.from("signature_signers").update({ status: "viewed", viewed_at: new Date().toISOString() }).eq("id", signer.id);
      await logEvent(Number(request.id), "viewed", req, Number(signer.id));
    }
    const signers = await loadSigners(Number(request.id));
    const done = request.status === "completed";
    return res.json({
      title: request.title,
      message: request.message,
      condominiumName: request.condominiums?.name || "Condomínio",
      managerName: request.users?.name || "Síndico(a)",
      status: request.status,
      expiresAt: request.expires_at,
      documentSha256: request.document_sha256,
      documentUrl: await signedUrl(request.documents.file_key, 1800),
      documentMimeType: request.documents.mime_type,
      manifestUrl: done && request.manifest_file_key ? await signedUrl(request.manifest_file_key, 1800) : null,
      signer: {
        name: signer.name,
        emailMasked: maskEmail(signer.email),
        role: ROLE_LABEL[signer.role as SignerRole] || "Parte",
        status: signer.status === "pending" ? "viewed" : signer.status,
        signedAt: signer.signed_at,
        canSignNow: request.status === "pending" && canSignNow(signers.map(toState), Number(signer.id), request.sequential),
        cpfOnFile: Boolean(signer.cpf),
      },
      parties: signers.map((s) => ({ name: s.name, role: ROLE_LABEL[s.role as SignerRole] || "Parte", status: s.status === "viewed" ? "pending" : s.status })),
      consentText: CONSENT_TEXT,
      consentVersion: CONSENT_VERSION,
    });
  } catch (error) { return sendError(res, error); }
});

signaturesRouter.post("/public/:token/otp", publicLimiter, async (req, res) => {
  try {
    const signer = await signerByToken(String(req.params.token));
    const request = signer.signature_requests;
    assertOpen(request);
    if (signer.status === "signed" || signer.status === "declined") throw new HttpError(409, "Você já respondeu a esta solicitação.");
    if (Number(signer.otp_sent_count) >= OTP_MAX_SENDS) throw new HttpError(429, "Limite de códigos atingido. Peça um novo link ao síndico.");
    const { code, otpHash } = newOtp();
    await supabaseAdmin.from("signature_signers").update({
      otp_hash: otpHash,
      otp_expires_at: new Date(Date.now() + OTP_TTL_MS).toISOString(),
      otp_attempts: 0,
      otp_sent_count: Number(signer.otp_sent_count) + 1,
    }).eq("id", signer.id);
    await sendEmail({
      to: signer.email,
      subject: `Seu código para assinar: ${code}`,
      html: `<p>Use o código <strong style="font-size:20px;letter-spacing:3px">${code}</strong> para assinar <strong>${escapeHtml(request.title)}</strong>.</p><p style="font-size:12px;color:#666">Vale por 10 minutos. Se você não pediu, ignore este e-mail.</p>`,
    });
    await logEvent(Number(request.id), "otp_sent", req, Number(signer.id));
    return res.json({ sentTo: maskEmail(signer.email), expiresInSeconds: OTP_TTL_MS / 1000 });
  } catch (error) { return sendError(res, error); }
});

signaturesRouter.post("/public/:token/sign", publicLimiter, async (req, res) => {
  const parsed = z.object({
    typedName: z.string().trim().min(3).max(200),
    cpf: z.string().trim().max(20).optional().nullable(),
    otp: z.string().trim().regex(/^\d{6}$/),
    signatureImage: z.string().max(300_000),
    consent: z.literal(true),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Preencha o nome, o código recebido, a assinatura e aceite o termo." });
  try {
    const signer = await signerByToken(String(req.params.token));
    const request = signer.signature_requests;
    assertOpen(request);
    const signers = await loadSigners(Number(request.id));
    if (!canSignNow(signers.map(toState), Number(signer.id), request.sequential)) {
      throw new HttpError(409, signer.status === "signed" ? "Você já assinou este documento." : "Aguarde a sua vez: este documento segue uma ordem de assinatura.");
    }
    if (!signer.otp_hash || !signer.otp_expires_at || new Date(signer.otp_expires_at).getTime() < Date.now()) {
      throw new HttpError(400, "Código expirado. Peça um novo código.");
    }
    if (Number(signer.otp_attempts) >= OTP_MAX_ATTEMPTS) throw new HttpError(429, "Muitas tentativas. Peça um novo código.");
    if (!otpMatches(parsed.data.otp, signer.otp_hash)) {
      await supabaseAdmin.from("signature_signers").update({ otp_attempts: Number(signer.otp_attempts) + 1 }).eq("id", signer.id);
      await logEvent(Number(request.id), "otp_failed", req, Number(signer.id));
      throw new HttpError(400, "Código incorreto.");
    }
    if (!typedNameMatches(parsed.data.typedName, signer.name)) {
      throw new HttpError(400, `O nome digitado precisa ser o do convite: ${signer.name}.`);
    }
    const cpf = onlyDigits(parsed.data.cpf || signer.cpf);
    if (cpf && !isValidCpf(cpf)) throw new HttpError(400, "CPF inválido.");
    if (signer.cpf && cpf !== onlyDigits(signer.cpf)) throw new HttpError(400, "O CPF não confere com o cadastrado pelo síndico.");
    const image = parseSignatureImage(parsed.data.signatureImage);
    const now = new Date().toISOString();
    const { data: updated, error } = await supabaseAdmin.from("signature_signers").update({
      status: "signed",
      signed_at: now,
      otp_verified_at: now,
      otp_hash: null,
      typed_name: parsed.data.typedName,
      signed_cpf: cpf || null,
      signature_image: parsed.data.signatureImage,
      signature_image_sha256: image.sha256,
      signed_ip: req.ip || null,
      signed_user_agent: String(req.headers["user-agent"] || "").slice(0, 400),
      consent_version: CONSENT_VERSION,
    }).eq("id", signer.id).in("status", ["pending", "viewed"]).select("id");
    if (error) throw new HttpError(500, error.message);
    if (!updated?.length) throw new HttpError(409, "Você já assinou este documento.");
    await logEvent(Number(request.id), "signed", req, Number(signer.id), { documentSha256: request.document_sha256, signatureImageSha256: image.sha256 });
    await finalizeIfComplete(Number(request.id), req);
    return res.json({ success: true });
  } catch (error) { return sendError(res, error); }
});

signaturesRouter.post("/public/:token/decline", publicLimiter, async (req, res) => {
  const parsed = z.object({ reason: z.string().trim().min(3).max(1000) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Conte brevemente o motivo da recusa." });
  try {
    const signer = await signerByToken(String(req.params.token));
    const request = signer.signature_requests;
    assertOpen(request);
    const { data: updated } = await supabaseAdmin.from("signature_signers")
      .update({ status: "declined", declined_at: new Date().toISOString(), decline_reason: parsed.data.reason })
      .eq("id", signer.id).in("status", ["pending", "viewed"]).select("id");
    if (!updated?.length) throw new HttpError(409, "Você já respondeu a esta solicitação.");
    await logEvent(Number(request.id), "declined", req, Number(signer.id), { reason: parsed.data.reason });
    await finalizeIfComplete(Number(request.id), req);
    return res.json({ success: true });
  } catch (error) { return sendError(res, error); }
});

/* ======================= Rotas do síndico (autenticadas) ======================= */

signaturesRouter.get("/", requireUser, async (req: AuthRequest, res) => {
  try {
    const u = user(req);
    const condominiumId = Number(req.query.condominiumId || 0);
    let q = supabaseAdmin
      .from("signature_requests")
      .select("*,condominiums(name),signature_signers(id,name,status,role,sign_order)")
      .eq("user_id", u.accountOwnerId)
      .order("created_at", { ascending: false })
      .limit(200);
    if (condominiumId) { await db.assertCondominium(access(u), condominiumId); q = q.eq("condominium_id", condominiumId); }
    if (u.allowedCondominiumIds?.length) q = q.in("condominium_id", u.allowedCondominiumIds);
    const { data, error } = await q;
    if (error) throw new HttpError(500, error.message);
    return res.json((data || []).map((r: any) => ({
      id: Number(r.id),
      title: r.title,
      condominiumId: Number(r.condominium_id),
      condominiumName: r.condominiums?.name || "",
      documentId: Number(r.document_id),
      status: r.status === "pending" && new Date(r.expires_at).getTime() < Date.now() ? "expired" : r.status,
      sequential: r.sequential,
      provider: r.provider || "sindcopilot",
      signatureMode: r.signature_mode || "electronic",
      expiresAt: r.expires_at,
      completedAt: r.completed_at,
      createdAt: r.created_at,
      signed: (r.signature_signers || []).filter((s: any) => s.status === "signed").length,
      total: (r.signature_signers || []).length,
    })));
  } catch (error) { return sendError(res, error); }
});

signaturesRouter.get("/docwallet/modes", requireUser, async (req: AuthRequest, res) => {
  try {
    return res.json({ modes: await docwalletModes(req) });
  } catch (error) { return sendDocWalletError(res, error); }
});

signaturesRouter.get("/:id", requireUser, async (req: AuthRequest, res) => {
  try {
    const request = await loadRequest(user(req), Number(req.params.id));
    let externalLinks: Record<number, string> = {};
    let syncError: string | null = null;
    if (request.provider === "docwallet") {
      try {
        const sig = await syncDocWallet(req, request) || (request.external_signature_id ? await getDocWalletRequest(req, String(request.external_signature_id)) : null);
        if (sig) {
          const signersNow = await loadSigners(Number(request.id));
          const urlByEmail = new Map(sig.parties.map((p) => [p.email, p.url]));
          externalLinks = Object.fromEntries(signersNow.map((s) => [Number(s.id), urlByEmail.get(String(s.email).toLowerCase()) || ""]).filter(([, url]) => url));
        }
      } catch (error) { syncError = friendlyDocWalletError(error).message; }
    }
    const signers = await loadSigners(Number(request.id));
    const { data: events } = await supabaseAdmin.from("signature_events").select("*").eq("request_id", request.id).order("created_at");
    const nameById = new Map(signers.map((s) => [Number(s.id), s.name]));
    return res.json({
      id: Number(request.id),
      title: request.title,
      message: request.message,
      condominiumName: request.condominiums?.name || "",
      documentTitle: request.documents?.title || request.document_file_name,
      documentUrl: request.documents?.file_key ? await signedUrl(request.documents.file_key).catch(() => null) : null,
      documentSha256: request.document_sha256,
      status: request.status === "pending" && new Date(request.expires_at).getTime() < Date.now() ? "expired" : request.status,
      sequential: request.sequential,
      expiresAt: request.expires_at,
      completedAt: request.completed_at,
      manifestStatus: request.manifest_status,
      manifestUrl: request.manifest_file_key ? await signedUrl(request.manifest_file_key).catch(() => null) : null,
      provider: request.provider || "sindcopilot",
      signatureMode: request.signature_mode || "electronic",
      externalStatus: request.external_status || null,
      externalLinks,
      syncError,
      signers: signers.map(publicSigner),
      events: (events || []).map((e: any) => ({ id: Number(e.id), type: e.type, at: e.created_at, who: e.signer_id ? nameById.get(Number(e.signer_id)) || null : null })),
    });
  } catch (error) { return sendError(res, error); }
});

signaturesRouter.post("/", requireUser, async (req: AuthRequest, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Dados inválidos", details: parsed.error.flatten() });
  try {
    const u = user(req);
    if (u.accountRole === "viewer") throw new HttpError(403, "Seu acesso é somente leitura");
    const input = parsed.data;
    const emails = input.signers.map((s) => s.email);
    if (new Set(emails).size !== emails.length) throw new HttpError(400, "Cada signatário precisa de um e-mail diferente.");
    for (const s of input.signers) if (s.cpf && !isValidCpf(s.cpf)) throw new HttpError(400, `CPF inválido para ${s.name}.`);
    const document: any = await db.getDocument(access(u), input.documentId);
    await db.assertCondominium(access(u), Number(document.condominiumId), true);
    if (!SIGNABLE_TYPES.includes(document.type)) throw new HttpError(400, "Este tipo de documento não vai para assinatura (notas, boletos etc.).");
    const bytes = await downloadDocument(document.fileKey);
    const managerName = u.name || "A gestão do condomínio";
    if (input.provider === "docwallet") return await createViaDocWallet(req, res, u, input, document, bytes);
    const { data: request, error } = await supabaseAdmin.from("signature_requests").insert({
      user_id: u.accountOwnerId,
      condominium_id: document.condominiumId,
      document_id: input.documentId,
      created_by: u.id,
      title: input.title || document.title || document.fileName,
      message: input.message || null,
      sequential: input.sequential,
      document_sha256: sha256(bytes),
      document_file_name: document.fileName,
      expires_at: new Date(Date.now() + input.expiresInDays * 86_400_000).toISOString(),
    }).select("*,condominiums(name)").single();
    if (error || !request) throw new HttpError(500, error?.message || "Falha ao criar a solicitação");
    await logEvent(Number(request.id), "created", req, null, { documentSha256: request.document_sha256, signers: input.signers.length });

    const rows = input.signers.map((s, index) => ({
      request_id: request.id,
      name: s.name,
      email: s.email,
      phone: s.phone || null,
      cpf: s.cpf ? onlyDigits(s.cpf) : null,
      role: s.role,
      sign_order: input.sequential ? s.signOrder ?? index + 1 : 1,
      token_hash: newSignerToken().tokenHash, // substituído em issueLink
      token_expires_at: request.expires_at,
    }));
    const { data: signers, error: signersError } = await supabaseAdmin.from("signature_signers").insert(rows).select("*");
    if (signersError || !signers) throw new HttpError(500, signersError?.message || "Falha ao cadastrar signatários");

    const notify = new Set(nextSignersToNotify(signers.map(toState), input.sequential).map((s) => s.id));
    const links: Array<{ signerId: number; name: string; phone: string | null; link: string | null }> = [];
    for (const signer of signers) {
      const link = notify.has(Number(signer.id)) ? await issueLink(request, signer, managerName, req) : null;
      links.push({ signerId: Number(signer.id), name: signer.name, phone: signer.phone, link });
    }
    await db.createActivity(access(u), { condominiumId: document.condominiumId, type: "signature_requested", title: `Assinatura solicitada: "${request.title}"` });
    return res.status(201).json({ id: Number(request.id), links });
  } catch (error) { return sendError(res, error); }
});

signaturesRouter.post("/:id/signers/:signerId/remind", requireUser, async (req: AuthRequest, res) => {
  try {
    const u = user(req);
    const request = await loadRequest(u, Number(req.params.id), true);
    if (request.status !== "pending") throw new HttpError(409, "A solicitação não está mais aberta.");
    if (request.provider === "docwallet") {
      const signer = (await loadSigners(Number(request.id))).find((s) => Number(s.id) === Number(req.params.signerId));
      if (!signer) throw new HttpError(404, "Signatário não encontrado");
      try {
        const sig = await getDocWalletRequest(req, String(request.external_signature_id));
        const party = sig.parties.find((p) => p.email === String(signer.email).toLowerCase());
        if (!party?.url) throw new HttpError(409, "A DocWallet ainda não liberou o link deste signatário.");
        return res.json({ link: party.url, phone: signer.phone });
      } catch (error) { return sendDocWalletError(res, error); }
    }
    if (new Date(request.expires_at).getTime() < Date.now()) throw new HttpError(410, "Prazo encerrado. Crie uma nova solicitação.");
    const signers = await loadSigners(Number(request.id));
    const signer = signers.find((s) => Number(s.id) === Number(req.params.signerId));
    if (!signer) throw new HttpError(404, "Signatário não encontrado");
    if (signer.status === "signed" || signer.status === "declined") throw new HttpError(409, "Este signatário já respondeu.");
    if (request.sequential && !canSignNow(signers.map(toState), Number(signer.id), true)) throw new HttpError(409, "Ainda não é a vez deste signatário.");
    const link = await issueLink(request, signer, u.name || "A gestão do condomínio", req, true);
    return res.json({ link, phone: signer.phone });
  } catch (error) { return sendError(res, error); }
});

signaturesRouter.post("/:id/cancel", requireUser, async (req: AuthRequest, res) => {
  try {
    const u = user(req);
    const request = await loadRequest(u, Number(req.params.id), true);
    if (request.status !== "pending") throw new HttpError(409, "Só é possível cancelar solicitações em andamento.");
    if (request.provider === "docwallet" && request.external_signature_id) {
      try { await cancelDocWalletRequest(req, String(request.external_signature_id)); }
      catch (error) { return sendDocWalletError(res, error); }
    }
    await supabaseAdmin.from("signature_requests").update({ status: "cancelled", cancelled_at: new Date().toISOString() }).eq("id", request.id);
    await logEvent(Number(request.id), "cancelled", req);
    return res.json({ success: true });
  } catch (error) { return sendError(res, error); }
});

signaturesRouter.post("/:id/manifest", requireUser, async (req: AuthRequest, res) => {
  try {
    const request = await loadRequest(user(req), Number(req.params.id), true);
    if (request.provider === "docwallet") throw new HttpError(409, "Nas assinaturas DocWallet o documento assinado e as evidências ficam na DocWallet.");
    if (request.status !== "completed") throw new HttpError(409, "O manifesto sai quando todos assinarem.");
    await generateManifest(Number(request.id));
    return res.json({ success: true });
  } catch (error) { return sendError(res, error); }
});
