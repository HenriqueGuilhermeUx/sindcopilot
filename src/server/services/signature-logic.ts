import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

// Regras puras da assinatura eletrônica (sem banco), para testar isoladamente.

export const CONSENT_VERSION = "2026-12-v1";

export const CONSENT_TEXT =
  "Declaro que li o documento, que sou a pessoa identificada acima e que concordo em assiná-lo eletronicamente. " +
  "Reconheço esta assinatura como válida entre as partes, nos termos do art. 10, § 2º, da MP 2.200-2/2001.";

export const SIGNER_ROLES = ["sindico", "subsindico", "conselheiro", "administradora", "fornecedor", "condomino", "testemunha", "outro"] as const;
export type SignerRole = (typeof SIGNER_ROLES)[number];

export const ROLE_LABEL: Record<SignerRole, string> = {
  sindico: "Síndico(a)",
  subsindico: "Subsíndico(a)",
  conselheiro: "Conselheiro(a)",
  administradora: "Administradora",
  fornecedor: "Fornecedor",
  condomino: "Condômino(a)",
  testemunha: "Testemunha",
  outro: "Parte",
};

export const sha256 = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");

export function newSignerToken() {
  const token = randomBytes(32).toString("base64url");
  return { token, tokenHash: sha256(token) };
}

export function newOtp() {
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  return { code, otpHash: sha256(code) };
}

export function otpMatches(code: string, otpHash: string | null | undefined) {
  if (!otpHash || !/^\d{6}$/.test(code)) return false;
  const a = Buffer.from(sha256(code));
  const b = Buffer.from(otpHash);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const OTP_TTL_MS = 10 * 60_000;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_MAX_SENDS = 6;

export function onlyDigits(value: string | null | undefined) {
  return String(value || "").replace(/\D/g, "");
}

export function isValidCpf(value: string | null | undefined) {
  const cpf = onlyDigits(value);
  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false;
  const digit = (len: number) => {
    let sum = 0;
    for (let i = 0; i < len; i += 1) sum += Number(cpf[i]) * (len + 1 - i);
    const rest = (sum * 10) % 11;
    return rest === 10 ? 0 : rest;
  };
  return digit(9) === Number(cpf[9]) && digit(10) === Number(cpf[10]);
}

export function maskCpf(value: string | null | undefined) {
  const cpf = onlyDigits(value);
  if (cpf.length !== 11) return null;
  return `***.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-**`;
}

export function maskEmail(value: string) {
  const [user, domain] = value.split("@");
  if (!domain) return value;
  const visible = user.slice(0, Math.min(2, user.length));
  return `${visible}${"*".repeat(Math.max(1, user.length - visible.length))}@${domain}`;
}

export function normalizeName(value: string) {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** O nome digitado deve corresponder ao nome cadastrado (ignora acentos e caixa). */
export function typedNameMatches(typed: string, expected: string) {
  const a = normalizeName(typed);
  const b = normalizeName(expected);
  if (!a || !b) return false;
  if (a === b) return true;
  const [firstA, ...restA] = a.split(" ");
  const [firstB, ...restB] = b.split(" ");
  // Aceita abreviação dos nomes do meio, exigindo primeiro e último nome.
  return firstA === firstB && (restA.at(-1) || "") === (restB.at(-1) || "");
}

const MAX_SIGNATURE_IMAGE_BYTES = 200 * 1024;

export function parseSignatureImage(dataUrl: string) {
  const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl || "");
  if (!match) throw new Error("Desenhe a sua assinatura antes de concluir.");
  const bytes = Buffer.from(match[1], "base64");
  if (bytes.length < 200) throw new Error("A assinatura desenhada está vazia.");
  if (bytes.length > MAX_SIGNATURE_IMAGE_BYTES) throw new Error("A imagem da assinatura é muito grande.");
  if (bytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") throw new Error("Imagem de assinatura inválida.");
  return { bytes, sha256: sha256(bytes) };
}

export type SignerState = { id: number; signOrder: number; status: "pending" | "viewed" | "signed" | "declined" };

/** Em fluxo sequencial, só assina quem tem a menor ordem ainda pendente. */
export function canSignNow(signers: SignerState[], signerId: number, sequential: boolean) {
  const me = signers.find((s) => s.id === signerId);
  if (!me || me.status === "signed" || me.status === "declined") return false;
  if (!sequential) return true;
  const open = signers.filter((s) => s.status !== "signed");
  const minOrder = Math.min(...open.map((s) => s.signOrder));
  return me.signOrder === minOrder;
}

export function nextSignersToNotify(signers: SignerState[], sequential: boolean) {
  const open = signers.filter((s) => s.status === "pending" || s.status === "viewed");
  if (!sequential) return open;
  if (!open.length) return [];
  const minOrder = Math.min(...open.map((s) => s.signOrder));
  return open.filter((s) => s.signOrder === minOrder);
}

export function requestStatusAfter(signers: SignerState[]): "pending" | "completed" | "declined" {
  if (signers.some((s) => s.status === "declined")) return "declined";
  if (signers.length && signers.every((s) => s.status === "signed")) return "completed";
  return "pending";
}
