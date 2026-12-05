import type { Request } from "express";
import { authenticatedAccount, ensureNexOfficeAccount, nexoffice } from "../nexoffice-api";

/**
 * Assinatura pela DocWallet (via NexOffice). Usada quando o síndico precisa de
 * assinatura com certificado digital ICP-Brasil (ou prefere a trilha DocWallet).
 * O SindCopilot nunca vê certificado, senha nem credencial do provedor.
 */

export type DocWalletMode = "electronic" | "icp_brasil";

export type DocWalletParty = { name: string; email: string; status: string; signedAt: string | null; url: string };

export type DocWalletSignature = {
  id: string;
  status: string;
  parties: DocWalletParty[];
  icpStatus: string | null;
};

type Access = { sourceProduct: "sindcopilot"; externalWorkspaceRef: string; externalUserSubject: string; email: string };

async function accessFor(req: Request, provision: boolean): Promise<Access> {
  const account = await authenticatedAccount(req);
  if (!account) throw Object.assign(new Error("Sessão expirada. Entre novamente."), { status: 401 });
  if (provision) await ensureNexOfficeAccount(account);
  return {
    sourceProduct: "sindcopilot",
    externalWorkspaceRef: account.ownerId,
    externalUserSubject: account.current.id,
    email: String(account.current.email || account.authUser.email || "").toLowerCase(),
  };
}

const qs = (access: Access) => new URLSearchParams(access as unknown as Record<string, string>).toString();

/** Mensagens que o síndico entende para os erros do NexOffice/DocWallet. */
export function friendlyDocWalletError(error: any): { status: number; message: string; needsConnection: boolean } {
  const code = String(error?.code || error?.message || "");
  const status = Number(error?.status || 502);
  const map: Record<string, string> = {
    nexoffice_not_configured: "A integração com a DocWallet ainda não foi configurada.",
    docwallet_not_configured: "A DocWallet ainda não está conectada a esta conta.",
    docwallet_unreachable: "A DocWallet está indisponível agora. Tente de novo em alguns minutos.",
    onboarding_required: "Abra o NexOffice uma vez para ativar o acesso e conectar a DocWallet.",
    workspace_not_provisioned: "Abra o NexOffice uma vez para ativar o acesso e conectar a DocWallet.",
    icp_external_actions_disabled: "A assinatura ICP-Brasil ainda não está habilitada para esta conta.",
    icp_signature_unavailable: "A assinatura ICP-Brasil não está disponível agora.",
    signature_allowance_exhausted: "A franquia mensal de assinaturas DocWallet acabou.",
    human_confirmation_required: "Confirme que os signatários usarão certificado digital ICP-Brasil.",
    read_only_member: "Seu acesso é somente leitura.",
    file_too_large: "O arquivo passa de 20 MB.",
    unsupported_file_type: "Para a DocWallet, use PDF, JPG ou PNG.",
  };
  const needsConnection = ["docwallet_not_configured", "onboarding_required", "workspace_not_provisioned"].includes(code)
    || (status === 409 && /connect|conex|vincul/i.test(code));
  return {
    status: status >= 400 && status < 600 ? status : 502,
    message: map[code] || (status === 409 ? "Conecte a DocWallet no NexOffice para usar esta opção." : "Não foi possível falar com a DocWallet agora."),
    needsConnection,
  };
}

export async function docwalletModes(req: Request) {
  const access = await accessFor(req, true);
  const payload = await nexoffice<any>(`/v1/platform/documents/signature-modes?${qs(access)}`, "GET");
  const modes = Array.isArray(payload?.modes) ? payload.modes : [];
  return modes.map((m: any) => ({
    id: String(m.id) as DocWalletMode,
    label: String(m.label || m.id),
    available: m.available === true,
    description: String(m.description || ""),
  }));
}

function normalizeSignature(payload: any): DocWalletSignature {
  const sig = payload?.signature || {};
  return {
    id: String(sig.id || ""),
    status: String(sig.status || "pending"),
    parties: (Array.isArray(sig.parties) ? sig.parties : []).map((p: any) => ({
      name: String(p.name || ""),
      email: String(p.email || "").toLowerCase(),
      status: String(p.status || "pending"),
      signedAt: p.signedAt || null,
      url: String(p.url || ""),
    })),
    icpStatus: payload?.icp?.status ? String(payload.icp.status) : null,
  };
}

export async function createDocWalletRequest(req: Request, input: {
  fileName: string;
  mimeType: string;
  bytes: Buffer;
  title: string;
  parties: Array<{ name: string; email: string }>;
  mode: DocWalletMode;
  humanConfirmed: boolean;
}) {
  const access = await accessFor(req, true);
  const uploaded = await nexoffice<any>("/v1/platform/documents/upload", "POST", {
    ...access,
    fileName: input.fileName,
    mimeType: input.mimeType,
    contentBase64: input.bytes.toString("base64"),
    title: input.title,
    type: "condo_document",
  });
  const documentId = String(uploaded?.document?.id || "");
  if (!documentId) throw Object.assign(new Error("docwallet_upload_failed"), { status: 502 });
  const created = await nexoffice<any>(`/v1/platform/documents/${encodeURIComponent(documentId)}/signatures`, "POST", {
    ...access,
    parties: input.parties,
    mode: input.mode,
    humanConfirmed: input.mode === "icp_brasil" ? input.humanConfirmed : false,
  });
  return { documentId, signature: normalizeSignature(created) };
}

export async function getDocWalletRequest(req: Request, signatureId: string) {
  const access = await accessFor(req, false);
  return normalizeSignature(await nexoffice<any>(`/v1/platform/documents/signatures/${encodeURIComponent(signatureId)}?${qs(access)}`, "GET"));
}

export async function cancelDocWalletRequest(req: Request, signatureId: string) {
  const access = await accessFor(req, false);
  await nexoffice<any>(`/v1/platform/documents/signatures/${encodeURIComponent(signatureId)}/cancel`, "POST", access);
}

export { requestStatusFromDocWallet, signerStatusFromDocWallet } from "./signature-docwallet-status";
