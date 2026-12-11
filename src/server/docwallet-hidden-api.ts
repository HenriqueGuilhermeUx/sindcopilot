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
  type DocWalletPlanCode,
} from "./services/docwallet-hidden";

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
    return res.status(status).json({ ok: false, error: e.code, message: e.message, limit: e.limit ?? null });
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
    const usage = await getDocWalletUsage().catch(() => null);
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
  if (body.signatureMode === "icp" && body.icpConfirmed !== true)
    return res.status(400).json({ ok: false, error: "icp_confirmation_required",
      message: "Assinatura ICP-Brasil exige confirmacao explicita." });
  try {
    await db.assertCondominium(user as db.Access, body.condominiumId, true);
    const plan = await planFor(user);
    if (!plan) return res.status(403).json({ ok: false, error: "plan_not_included" });
    const out = await createDocWalletSignature({
      externalRef: body.externalRef,
      workspaceRef: `condo-${body.condominiumId}`,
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
