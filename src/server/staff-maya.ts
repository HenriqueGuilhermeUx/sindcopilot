import { Router } from "express";
import { resolveContextUser } from "./core/context";
import { supabaseAdmin } from "./core/supabase";
import { ENV } from "./core/env";
import * as db from "./services/data";
import { buildOperationalContext } from "./assistant-api";
import { consume, getEntitlements } from "./services/entitlements";
import {
  STAFF_MAYA_DEFAULT_URL,
  buildMayaContextPayload,
  isStaffMayaNotConfigured,
  parseCondominiumId,
} from "./staff-maya-context";

/**
 * staff-maya.ts — Maya do SindCopilot (Ecossistema Alternative Ventures, Fase 1).
 *
 * A Maya é a marca de superfície do Assistente 360: mesmo contexto operacional,
 * mesmo histórico de conversa e mesmo limite de IA do plano. A diferença é o
 * motor — a conversa vai para a função `sindcopilot-assistant.mts` do Staff,
 * que responde/organiza/sugere e prepara rascunhos (nível 1). Nada é enviado,
 * agendado, assinado ou publicado por aqui.
 *
 * Rotas (montadas em `/api/staff`):
 * - GET  /session   — validação de sessão para o gateway Staff
 *                      (`X-Staff-Source: sindcopilot`). Responde
 *                      `{ valid, userId }`; sem efeito colateral.
 * - GET  /context   — contexto operacional só-leitura do síndico logado.
 * - POST /assistant — proxy autenticado para a função Staff.
 *
 * Sem `STAFF_SINDCOPILOT_SERVICE_KEY` a rota POST responde
 * `503 staff_maya_not_configured` e o front cai para o Assistente local.
 */

export const staffMayaRouter = Router();

function bearer(req: { headers: Record<string, any> }) {
  const value = req.headers.authorization;
  return typeof value === "string" && value.startsWith("Bearer ") ? value.slice(7) : null;
}

staffMayaRouter.get("/session", async (req, res) => {
  const token = bearer(req);
  if (!token) return res.status(401).json({ valid: false, error: "unauthorized" });
  const { data, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !data.user) return res.status(401).json({ valid: false, error: "unauthorized" });
  return res.json({ valid: true, userId: data.user.id });
});

staffMayaRouter.get("/context", async (req, res) => {
  try {
    const user = await resolveContextUser(req);
    if (!user) return res.status(401).json({ error: "Sua sessão expirou. Entre novamente." });
    if (user.accountRole === "viewer") return res.status(403).json({ error: "Seu acesso é somente leitura." });

    const condominiumId = parseCondominiumId(req.query?.condominiumId);
    const summary = await buildOperationalContext(user, condominiumId);
    return res.json({
      workspaceId: user.accountOwnerId,
      condominiumId: condominiumId ?? null,
      summary,
      integrations: {
        // DocWallet DESLIGADA até o NexOffice estar no ar (Fase 1). Quando
        // ligar, ler o estado real de `docwalletModes` (services/signature-docwallet).
        docWalletEnabled: false,
        smartBotsMode: "manual_wa_me",
        modoEnabled: false,
      },
      generatedAt: new Date().toISOString(),
    });
  } catch (error: any) {
    console.error("[Staff Maya context]", error);
    return res.status(500).json({ error: error?.message || "Não foi possível montar o contexto agora." });
  }
});

staffMayaRouter.post("/assistant", async (req, res) => {
  try {
    const user = await resolveContextUser(req);
    if (!user) return res.status(401).json({ error: "Sua sessão expirou. Entre novamente." });
    if (user.accountRole === "viewer") return res.status(403).json({ error: "Seu acesso é somente leitura." });

    const message = String(req.body?.message || "").trim();
    const condominiumId = parseCondominiumId(req.body?.condominiumId);
    if (message.length < 2 || message.length > 4000) {
      return res.status(400).json({ error: "Digite uma pergunta entre 2 e 4.000 caracteres." });
    }

    const ent = await getEntitlements(user.accountOwnerId);
    if (ent.usage.aiCount >= ent.limits.aiPerMonth) {
      return res.status(403).json({ error: "Seu limite mensal de consultas à IA foi atingido." });
    }

    const serviceKey = String(ENV.STAFF_SINDCOPILOT_SERVICE_KEY || "").trim();
    const assistantUrl = String(ENV.STAFF_SINDCOPILOT_ASSISTANT_URL || "").trim() || STAFF_MAYA_DEFAULT_URL;
    if (!serviceKey) return res.status(503).json({ error: "staff_maya_not_configured" });

    const [summary, history] = await Promise.all([
      buildOperationalContext(user, condominiumId),
      db.listChatMessages(user, condominiumId, 6).catch(() => []),
    ]);
    const context = buildMayaContextPayload({
      workspaceId: user.accountOwnerId,
      workspaceName: user.name || undefined,
      condominiumId,
      contextText: summary,
      docWalletEnabled: false,
      smartBotsMode: "manual_wa_me",
      modoEnabled: false,
    });
    const conversationHistory = (history as any[])
      .filter((m) => m.role === "user" || m.role === "assistant")
      .map((m) => ({ role: m.role as "user" | "assistant", content: String(m.content || "") }));

    let staffResponse: Response;
    try {
      staffResponse = await fetch(assistantUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${serviceKey}`,
          "x-sindcopilot-workspace-id": user.accountOwnerId,
        },
        body: JSON.stringify({
          message,
          agentRole: "controller",
          conversationHistory,
          context,
          correlationId: crypto.randomUUID(),
        }),
        signal: AbortSignal.timeout(30_000),
      });
    } catch (error) {
      console.error("[Staff Maya transport]", error);
      return res.status(502).json({ error: "Não foi possível falar com a Maya agora. Tente novamente." });
    }

    const payload = (await staffResponse.json().catch(() => ({}))) as any;
    if (!staffResponse.ok) {
      if (isStaffMayaNotConfigured(staffResponse.status, payload)) {
        return res.status(503).json({ error: "staff_maya_not_configured" });
      }
      console.error("[Staff Maya upstream]", staffResponse.status);
      return res.status(502).json({ error: "Não foi possível falar com a Maya agora. Tente novamente." });
    }

    const content = String(payload?.response || "").trim();
    if (!content) return res.status(502).json({ error: "A Maya não retornou uma resposta." });

    // Persiste na mesma conversa do Assistente 360: a Maya é a superfície,
    // o histórico continua único. Falha de persistência não apaga a resposta.
    try {
      await db.createChatMessage(user, { condominiumId, role: "user", content: message });
      await db.createChatMessage(user, { condominiumId, role: "assistant", content });
      await db.createActivity(user, {
        condominiumId,
        type: "ai_query",
        title: `Consulta Maya: ${message.slice(0, 80)}`,
      });
      await consume(user.accountOwnerId, "ai");
    } catch (error) {
      console.error("[Staff Maya persist]", error);
    }

    return res.json({ content, source: "maya", via: "staff", degraded: false });
  } catch (error: any) {
    console.error("[Staff Maya assistant]", error);
    const message = String(error?.message || "Não foi possível concluir a consulta agora.");
    const status = error?.code === "UNAUTHORIZED" ? 401 : error?.code === "FORBIDDEN" ? 403 : 500;
    return res.status(status).json({ error: message });
  }
});
