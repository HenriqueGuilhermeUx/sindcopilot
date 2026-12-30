/**
 * staff-maya-context.ts — helpers puros da Maya do SindCopilot (sem I/O).
 *
 * A Maya é a superfície conversacional do Assistente 360: ela recebe SÓ o
 * contexto operacional montado pelo SindCopilot (o mesmo de `assistant-api.ts`
 * / `buildOperationalContext`) e repassa à função `sindcopilot-assistant.mts`
 * do Staff. Nada fora desse contexto chega ao motor.
 */

export const STAFF_MAYA_DEFAULT_URL =
  "https://app.smartbots.club/.netlify/functions/sindcopilot-assistant";

/** Teto do texto operacional enviado ao Staff (o motor corta em 6000). */
export const STAFF_MAYA_CONTEXT_TEXT_LIMIT = 6000;

export type MayaContextInput = {
  workspaceId: string;
  workspaceName?: string;
  condominiumId?: number;
  condominiumName?: string;
  /** Texto de `buildOperationalContext` (contagens + títulos, sem morador). */
  contextText: string;
  /** DocWallet está DESLIGADA até o NexOffice estar no ar (Fase 1). */
  docWalletEnabled: boolean;
  /** Hoje só `manual_wa_me` — não há envio automático de WhatsApp. */
  smartBotsMode: string;
  /** Modo ainda não integrado ao SindCopilot. */
  modoEnabled: boolean;
};

export type MayaContextPayload = {
  workspace: { id: string; name?: string };
  condominium?: { id: number; name?: string };
  summary: string;
  integrations: { docWalletEnabled: boolean; smartBotsMode: string; modoEnabled: boolean };
  priorities: unknown[];
};

/**
 * Monta o payload de contexto da Maya. Corta o texto operacional no teto e
 * nunca inclui nomes de moradores, documentos ou conteúdo jurídico — só o
 * resumo operacional que o próprio SindCopilot montou.
 */
export function buildMayaContextPayload(input: MayaContextInput): MayaContextPayload {
  const payload: MayaContextPayload = {
    workspace: {
      id: String(input.workspaceId || "").slice(0, 80),
      ...(input.workspaceName ? { name: String(input.workspaceName).slice(0, 160) } : {}),
    },
    summary: String(input.contextText || "").slice(0, STAFF_MAYA_CONTEXT_TEXT_LIMIT),
    integrations: {
      docWalletEnabled: input.docWalletEnabled === true,
      smartBotsMode: String(input.smartBotsMode || "manual_wa_me").slice(0, 40),
      modoEnabled: input.modoEnabled === true,
    },
    priorities: [],
  };
  if (typeof input.condominiumId === "number") {
    payload.condominium = {
      id: input.condominiumId,
      ...(input.condominiumName ? { name: String(input.condominiumName).slice(0, 160) } : {}),
    };
  }
  return payload;
}

/** Valida o condomínio opcional vindo da query/body (mesma regra do assistente). */
export function parseCondominiumId(raw: unknown): number | undefined {
  if (raw == null || raw === "") return undefined;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) throw new Error("Condomínio inválido.");
  return value;
}

/**
 * Detecta o "Maya não configurada" — 503 com o erro do proxy local ou o da
 * função Staff. O front usa isso para cair para o Assistente local sem
 * quebrar a página antes das envs existirem.
 */
export function isStaffMayaNotConfigured(status: number, body: any): boolean {
  if (status !== 503) return false;
  const error = String(body?.error || "");
  return error === "staff_maya_not_configured" || error === "staff_sindcopilot_bridge_not_configured";
}
