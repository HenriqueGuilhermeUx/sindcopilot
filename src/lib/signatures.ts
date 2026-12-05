import { supabase } from "@/lib/supabase";
import { apiUrl } from "@/lib/runtime";

export type SignerRole = "sindico" | "subsindico" | "conselheiro" | "administradora" | "fornecedor" | "condomino" | "testemunha" | "outro";
export type SignatureStatus = "pending" | "completed" | "declined" | "cancelled" | "expired";

export const ROLE_OPTIONS: Array<[SignerRole, string]> = [
  ["sindico", "Síndico(a)"],
  ["subsindico", "Subsíndico(a)"],
  ["conselheiro", "Conselheiro(a)"],
  ["administradora", "Administradora"],
  ["fornecedor", "Fornecedor"],
  ["condomino", "Condômino(a)"],
  ["testemunha", "Testemunha"],
  ["outro", "Outra parte"],
];

export const STATUS_LABEL: Record<SignatureStatus, string> = {
  pending: "Aguardando",
  completed: "Assinado por todos",
  declined: "Recusado",
  cancelled: "Cancelado",
  expired: "Prazo vencido",
};

export const SIGNER_STATUS_LABEL: Record<string, string> = {
  pending: "Não abriu",
  viewed: "Abriu o link",
  signed: "Assinou",
  declined: "Recusou",
};

export type SignatureProvider = "sindcopilot" | "docwallet";
export type SignatureMode = "electronic" | "icp_brasil";

export type DocWalletMode = { id: SignatureMode; label: string; available: boolean; description: string };

export type SignatureListItem = {
  id: number;
  title: string;
  condominiumId: number;
  condominiumName: string;
  documentId: number;
  status: SignatureStatus;
  sequential: boolean;
  provider: SignatureProvider;
  signatureMode: SignatureMode;
  expiresAt: string;
  completedAt: string | null;
  createdAt: string;
  signed: number;
  total: number;
};

export type SignatureSigner = {
  id: number;
  name: string;
  email: string;
  phone: string | null;
  role: SignerRole;
  roleLabel: string;
  signOrder: number;
  status: "pending" | "viewed" | "signed" | "declined";
  viewedAt: string | null;
  signedAt: string | null;
  declinedAt: string | null;
  declineReason: string | null;
};

export type SignatureDetail = {
  id: number;
  title: string;
  message: string | null;
  condominiumName: string;
  documentTitle: string | null;
  documentUrl: string | null;
  documentSha256: string;
  status: SignatureStatus;
  sequential: boolean;
  expiresAt: string;
  completedAt: string | null;
  manifestStatus: "not_ready" | "ready" | "failed";
  manifestUrl: string | null;
  provider: SignatureProvider;
  signatureMode: SignatureMode;
  externalStatus: string | null;
  /** Links DocWallet por signatário (só quando provider = docwallet). */
  externalLinks: Record<number, string>;
  syncError: string | null;
  signers: SignatureSigner[];
  events: Array<{ id: number; type: string; at: string; who: string | null }>;
};

export type NewSigner = { name: string; email: string; phone?: string; cpf?: string; role: SignerRole };

async function signaturesApi<T>(path: string, init?: RequestInit): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("Sua sessão expirou. Entre novamente.");
  const response = await fetch(apiUrl(`/api/signatures${path}`), {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...(init?.headers || {}),
    },
  });
  const payload = (await response.json().catch(() => ({}))) as T & { error?: string; needsConnection?: boolean };
  if (!response.ok) throw Object.assign(new Error(payload.error || "Não foi possível concluir a operação."), { needsConnection: payload.needsConnection === true });
  return payload;
}

export const listDocWalletModes = () => signaturesApi<{ modes: DocWalletMode[] }>("/docwallet/modes");

/** Abre o NexOffice (onde a DocWallet é conectada). */
export async function openNexOfficeHandoff() {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("Sua sessão expirou. Entre novamente.");
  const response = await fetch(apiUrl("/api/nexoffice/handoff"), { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: "{}" });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload?.url) throw new Error("Não foi possível abrir o NexOffice agora.");
  window.open(String(payload.url), "_blank", "noopener");
}

export const listSignatures = (condominiumId?: number) =>
  signaturesApi<SignatureListItem[]>(condominiumId ? `?condominiumId=${condominiumId}` : "");

export const getSignature = (id: number) => signaturesApi<SignatureDetail>(`/${id}`);

export const createSignature = (input: {
  documentId: number;
  title?: string;
  message?: string;
  expiresInDays: number;
  sequential: boolean;
  signers: NewSigner[];
  provider?: SignatureProvider;
  mode?: SignatureMode;
  humanConfirmed?: boolean;
}) => signaturesApi<{ id: number; provider?: SignatureProvider; mode?: SignatureMode; icpStatus?: string | null; links: Array<{ signerId: number; name: string; phone: string | null; link: string | null }> }>("", {
  method: "POST",
  body: JSON.stringify({ ...input, signers: input.signers.map((s, i) => ({ ...s, signOrder: i + 1 })) }),
});

export const remindSigner = (id: number, signerId: number) =>
  signaturesApi<{ link: string; phone: string | null }>(`/${id}/signers/${signerId}/remind`, { method: "POST" });

export const cancelSignature = (id: number) => signaturesApi<{ success: true }>(`/${id}/cancel`, { method: "POST" });

export const regenerateManifest = (id: number) => signaturesApi<{ success: true }>(`/${id}/manifest`, { method: "POST" });

export function whatsappLink(phone: string | null, name: string, link: string) {
  const digits = String(phone || "").replace(/\D/g, "");
  const number = digits.length >= 10 && digits.length <= 11 ? `55${digits}` : digits;
  const text = encodeURIComponent(`Olá, ${name.split(" ")[0]}! Segue o link para ler e assinar o documento do condomínio: ${link}`);
  return number ? `https://wa.me/${number}?text=${text}` : `https://wa.me/?text=${text}`;
}

/* ---------- Página pública do signatário (sem login) ---------- */

export type PublicSignature = {
  title: string;
  message: string | null;
  condominiumName: string;
  managerName: string;
  status: SignatureStatus;
  expiresAt: string;
  documentSha256: string;
  documentUrl: string;
  documentMimeType: string;
  manifestUrl: string | null;
  signer: { name: string; emailMasked: string; role: string; status: string; signedAt: string | null; canSignNow: boolean; cpfOnFile: boolean };
  parties: Array<{ name: string; role: string; status: string }>;
  consentText: string;
  consentVersion: string;
};

async function publicApi<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(apiUrl(`/api/signatures/public${path}`), body === undefined
    ? undefined
    : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const payload = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(payload.error || "Não foi possível concluir a operação.");
  return payload;
}

export const getPublicSignature = (token: string) => publicApi<PublicSignature>(`/${token}`);
export const requestSignatureCode = (token: string) => publicApi<{ sentTo: string; expiresInSeconds: number }>(`/${token}/otp`, {});
export const submitSignature = (token: string, input: { typedName: string; cpf?: string; otp: string; signatureImage: string; consent: true }) =>
  publicApi<{ success: true }>(`/${token}/sign`, input);
export const declineSignature = (token: string, reason: string) => publicApi<{ success: true }>(`/${token}/decline`, { reason });
