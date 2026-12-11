/**
 * Rotas server do DocWallet escondido no SindCopilot (rodada 2, reconciliado
 * ao contrato real do docwallet-backend #41). DESLIGADO por padrao: flag off
 * = 503 sem rede e sem tocar sessao. A DOCWALLET_API_KEY nunca vai ao browser.
 * Workspace = condominio validado da sessao (assertCondominium write), plano
 * = entitlement do dono da conta — nada disso vem do corpo.
 *
 * Webhook de conclusao NAO esta montado aqui: o express.json global consome o
 * corpo antes do router e o HMAC exige o rawBody exato. Helpers prontos em
 * services/docwallet-hidden.ts; montar rota raw antes do json (ou verify
 * callback) e pendencia antes de ligar — ver docs/DOCWALLET-ESCONDIDO.md.
 */
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { resolveContextUser, type ContextUser } from "./core/context";
import * as db from "./services/data";
import { getEntitlements } from "./services/entitlements";
import {
  DOCWALLET_PLAN_LIMITS, DocWalletHiddenError, createDocWalletSignature,
  docWalletHiddenEnabled, getDocWalletSignature, getDocWalletUsage,
  parseDocWalletWebhook, processDocWalletWebhookOnce, verifyDocWalletWebhook,
  type DocWalletPlanCode,
} from "./services/docwallet-hidden";
import { supabaseAdmin } from "./core/supabase";

export const docwalletHiddenRouter = Router();

type AuthRequest = Request & { docwalletUser?: ContextUser };

function disabled(res: Response) {
  return res.status(503).json({ ok: false, error: "disabled" });
}

async function requireUser(req: AuthRequest, res: Response): Promise<ContextUser | null> {
  try {
    const user = await resolveContextUser(req);
    if (!user) { res.status(401).json({ ok: false, error: "unauthorized" }); return null; }
    req.docwalletUser = user;
    return user;
  } catch {
    res.status(500).json({ ok: false, error: "session_check_failed" });
    return null;
  }
}

/** Plano pago do dono -> franquia DocWallet. free/trial nao tem franquia
 *  (decisao: quem paga usa). */
async function planFor(user: ContextUser): Promise<DocWalletPlanCode | null> {
  const ent = await getEntitlements(user.accountOwnerId);
  return ent.effectivePlan in DOCWALLET_PLAN_LIMITS
    ? (ent.effectivePlan as DocWalletPlanCode) : null;
}

function sendDocWalletError(res: Response, e: unknown) {
  if (e instanceof DocWalletHiddenError) {
    const status = e.code === "quota_exceeded" ? 402
      : e.code === "validation" ? 400
      : e.code === "too_large" ? 413
      : e.code === "idempotency_conflict" ? 409
      : e.code === "disabled" || e.code === "not_configured" ? 503 : 502;
    return res.status(status).json({ ok: false, error: e.code, message: e.message, limit: e.limit ?? null, quota: e.quota ?? null });
  }
  const message = e instanceof Error ? e.message : "";
  if (/não encontrad/i.test(message)) return res.status(404).json({ ok: false, error: "not_found" });
  if (/negado|somente leitura|permiss/i.test(message)) return res.status(403).json({ ok: false, error: "forbidden" });
  console.error("[DocWallet escondido]", e);
  return res.status(500).json({ ok: false, error: "internal" });
}

docwalletHiddenRouter.get("/status", async (req: AuthRequest, res) => {
  if (!docWalletHiddenEnabled()) return disabled(res);
  const user = await requireUser(req, res);
  if (!user) return;
  try {
    const plan = await planFor(user);
    if (!plan) return res.status(403).json({ ok: false, error: "plan_not_included" });
    const condominiumId = Number(req.query.condominiumId);
    let usage = null;
    if (Number.isInteger(condominiumId) && condominiumId > 0) {
      await db.assertCondominium(user as db.Access, condominiumId);
      usage = await getDocWalletUsage({ workspaceRef: `condo-${condominiumId}` }).catch(() => null);
    }
    return res.json({ ok: true, plan, limits: DOCWALLET_PLAN_LIMITS[plan], backendUsage: usage });
  } catch (e) { return sendDocWalletError(res, e); }
});

const signatureBody = z.object({
  condominiumId: z.number().int().positive(),
  externalRef: z.string().trim().min(1).max(120),
  title: z.string().trim().min(1).max(240),
  contentText: z.string().trim().min(1).max(200_000).optional(),
  pdfBase64: z.string().min(1).optional(),
  filename: z.string().trim().max(255).optional(),
  parties: z.array(z.object({
    name: z.string().trim().min(1).max(180),
    email: z.string().trim().email().max(180).optional(),
    phone: z.string().trim().max(80).optional(),
  })).min(1).max(20),
  signatureMode: z.enum(["electronic", "icp"]),
  icpConfirmed: z.boolean().optional(),
}).refine((b) => Boolean(b.contentText) !== Boolean(b.pdfBase64),
  { message: "Informe texto ou PDF, nao os dois." });

docwalletHiddenRouter.post("/signatures", async (req: AuthRequest, res) => {
  if (!docWalletHiddenEnabled()) return disabled(res);
  const user = await requireUser(req, res);
  if (!user) return;
  const parsed = signatureBody.safeParse(req.body);
  if (!parsed.success)
    return res.status(400).json({ ok: false, error: "validation", message: parsed.error.issues[0]?.message });
  const body = parsed.data;
  if (body.signatureMode === "icp" && !body.pdfBase64)
    return res.status(400).json({ ok: false, error: "icp_requires_pdf",
      message: "Assinatura ICP-Brasil exige o PDF original." });
  if (body.signatureMode === "icp" && body.icpConfirmed !== true)
    return res.status(400).json({ ok: false, error: "icp_confirmation_required",
      message: "Assinatura ICP-Brasil exige confirmacao explicita." });
  try {
    await db.assertCondominium(user as db.Access, body.condominiumId, true);
    const plan = await planFor(user);
    if (!plan) return res.status(403).json({ ok: false, error: "plan_not_included" });
    const out = await createDocWalletSignature({
      externalRef: body.externalRef,
      // workspace da sessao (condominio validado) + plano do entitlement;
      // workspace_limits derivado da tabela no cliente, nunca do corpo.
      workspaceRef: `condo-${body.condominiumId}`, planCode: plan,
      title: body.title, contentText: body.contentText,
      pdfBase64: body.pdfBase64, filename: body.filename,
      parties: body.parties, signatureMode: body.signatureMode,
    });
    return res.status(201).json({ ok: true, plan, ...out });
  } catch (e) { return sendDocWalletError(res, e); }
});

docwalletHiddenRouter.get("/signatures/:id", async (req: AuthRequest, res) => {
  if (!docWalletHiddenEnabled()) return disabled(res);
  const user = await requireUser(req, res);
  if (!user) return;
  try {
    const signature = await getDocWalletSignature(String(req.params.id));
    return res.json({ ok: true, signature });
  } catch (e) { return sendDocWalletError(res, e); }
});

/** Webhook DocWallet (rodada 3): montado com express.raw ANTES do
 *  express.json global (ver index.ts) p/ HMAC sobre o rawBody exato.
 *  Dedupe persistente por eventId em docwallet_webhook_events
 *  (SQL_DOCWALLET_WEBHOOK_EVENTS.sql, NAO aplicado): replay = 200 sem
 *  reprocessar. Flag off = 503 sem tocar banco. */
export async function docwalletHiddenWebhook(req: Request, res: Response) {
  if (!docWalletHiddenEnabled()) return disabled(res);
  const secret = process.env.DOCWALLET_WEBHOOK_SECRET;
  if (!secret) return res.status(503).json({ ok: false, error: "not_configured" });
  const raw = Buffer.isBuffer(req.body) ? req.body.toString("utf8")
    : typeof req.body === "string" ? req.body : "";
  if (!raw || !verifyDocWalletWebhook(raw, req.headers["x-docwallet-signature"] as string | undefined, secret))
    return res.status(401).json({ ok: false, error: "invalid_signature" });
  const event = parseDocWalletWebhook(raw);
  if (!event) return res.status(400).json({ ok: false, error: "invalid_event" });
  const headerEventId = req.headers["x-docwallet-event-id"];
  if (headerEventId && headerEventId !== event.eventId)
    return res.status(400).json({ ok: false, error: "event_id_mismatch" });
  if (event.product && event.product !== "sindcopilot")
    return res.status(400).json({ ok: false, error: "wrong_product" });
  const store = {
    claim: async (eventId: string) => {
      const { error } = await supabaseAdmin.from("docwallet_webhook_events")
        .insert({ event_id: eventId, event_type: event.type, signature_id: event.signature.id });
      if (!error) return true;
      if ((error as { code?: string }).code === "23505") return false; // unique = replay
      throw error;
    },
    release: async (eventId: string) => {
      await supabaseAdmin.from("docwallet_webhook_events").delete().eq("event_id", eventId);
    },
  };
  try {
    const { duplicate } = await processDocWalletWebhookOnce(event.eventId, store, async () => {
      console.log("[DocWallet webhook] signature.completed", event.eventId);
      // TODO pos-tabela: atualizar ata/contrato local pelo signature.id.
    });
    return res.json({ ok: true, received: true, eventId: event.eventId, duplicate });
  } catch (e) {
    console.error("[DocWallet webhook]", e);
    return res.status(503).json({ ok: false, error: "dedupe_store_unavailable" });
  }
}
