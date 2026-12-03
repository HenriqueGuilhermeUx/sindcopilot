import jsPDF from "jspdf";
import { ROLE_LABEL, maskCpf, type SignerRole } from "./signature-logic";

export type ManifestSigner = {
  name: string;
  email: string;
  role: SignerRole;
  signedAt: string;
  signedCpf: string | null;
  signedIp: string | null;
  signedUserAgent: string | null;
  otpVerifiedAt: string | null;
  signatureImage: string | null;
  signatureImageSha256: string | null;
};

export type ManifestInput = {
  requestId: number;
  title: string;
  condominiumName: string;
  managerName: string;
  documentFileName: string | null;
  documentSha256: string;
  createdAt: string;
  completedAt: string;
  consentVersion: string;
  consentText: string;
  signers: ManifestSigner[];
  events: Array<{ type: string; at: string; who: string | null; ip: string | null }>;
};

const fmt = (iso: string) =>
  new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "medium" }) + " (Brasília)";

const EVENT_LABEL: Record<string, string> = {
  created: "Solicitação criada",
  sent: "Link enviado",
  reminded: "Lembrete / novo link",
  viewed: "Documento aberto",
  otp_sent: "Código de verificação enviado",
  otp_failed: "Código incorreto",
  signed: "Assinou",
  declined: "Recusou",
  completed: "Todas as assinaturas concluídas",
  cancelled: "Cancelada pelo síndico",
};

/** Manifesto de assinaturas: vinculado ao documento original pelo SHA-256. */
export function buildManifestPdf(input: ManifestInput): Buffer {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const width = doc.internal.pageSize.getWidth();
  const height = doc.internal.pageSize.getHeight();
  const margin = 15;
  const content = width - margin * 2;
  let y = 18;

  const ensure = (needed: number) => {
    if (y + needed > height - 15) { doc.addPage(); y = 18; }
  };
  const write = (text: string, size = 10, style: "normal" | "bold" = "normal", color = 30) => {
    doc.setFont("helvetica", style);
    doc.setFontSize(size);
    doc.setTextColor(color);
    const lines = doc.splitTextToSize(text, content) as string[];
    ensure(lines.length * size * 0.45 + 1);
    doc.text(lines, margin, y);
    y += lines.length * size * 0.45 + 1.5;
  };

  write("SindCopilot · Manifesto de assinaturas eletrônicas", 15, "bold", 20);
  write(`Protocolo #${input.requestId} · ${input.title}`, 11, "bold", 40);
  write(`Condomínio: ${input.condominiumName} · Gestão: ${input.managerName}`, 9, "normal", 80);
  y += 2;

  write("Documento assinado", 11, "bold");
  write(`Arquivo: ${input.documentFileName || "documento"}`, 9);
  write(`SHA-256 do arquivo original: ${input.documentSha256}`, 8, "normal", 60);
  write("Para conferir, calcule o SHA-256 do arquivo original: o valor precisa ser idêntico ao acima. Qualquer alteração no arquivo muda o código.", 8, "normal", 90);
  write(`Solicitado em ${fmt(input.createdAt)} · Concluído em ${fmt(input.completedAt)}`, 9);
  y += 2;

  write("Signatários", 11, "bold");
  for (const signer of input.signers) {
    ensure(42);
    const top = y;
    doc.setDrawColor(210);
    doc.roundedRect(margin, top - 4, content, 36, 2, 2);
    y = top;
    write(`${signer.name} — ${ROLE_LABEL[signer.role] || "Parte"}`, 10, "bold");
    const cpf = maskCpf(signer.signedCpf);
    write(`E-mail: ${signer.email}${cpf ? ` · CPF: ${cpf}` : ""}`, 8.5);
    write(`Assinou em ${fmt(signer.signedAt)} · IP ${signer.signedIp || "—"}`, 8.5);
    write(`Identidade confirmada por código enviado ao e-mail${signer.otpVerifiedAt ? ` em ${fmt(signer.otpVerifiedAt)}` : ""}.`, 8.5);
    if (signer.signedUserAgent) write(`Dispositivo: ${signer.signedUserAgent.slice(0, 140)}`, 7, "normal", 110);
    if (signer.signatureImage) {
      try {
        doc.addImage(signer.signatureImage, "PNG", width - margin - 52, top - 2, 48, 18);
      } catch {
        // Imagem é complementar; o hash dela continua registrado abaixo.
      }
    }
    if (signer.signatureImageSha256) write(`Hash da rubrica: ${signer.signatureImageSha256.slice(0, 32)}…`, 7, "normal", 110);
    y = Math.max(y, top + 34);
  }

  y += 2;
  write("Termo aceito por todos os signatários", 11, "bold");
  write(`(${input.consentVersion}) ${input.consentText}`, 8.5, "normal", 60);

  y += 2;
  write("Trilha de auditoria", 11, "bold");
  for (const event of input.events) {
    write(`${fmt(event.at)} · ${EVENT_LABEL[event.type] || event.type}${event.who ? ` · ${event.who}` : ""}${event.ip ? ` · IP ${event.ip}` : ""}`, 8);
  }

  y += 3;
  write(
    "Assinatura eletrônica com validade entre as partes (MP 2.200-2/2001, art. 10, § 2º). Atos que exijam registro em cartório ou certificado ICP-Brasil " +
      "devem seguir a exigência do cartório ou da lei específica. Este manifesto foi gerado automaticamente pelo SindCopilot.",
    7.5, "normal", 110,
  );

  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page += 1) {
    doc.setPage(page);
    doc.setFontSize(7);
    doc.setTextColor(140);
    doc.text(`Protocolo #${input.requestId} · SHA-256 ${input.documentSha256.slice(0, 16)}… · página ${page}/${pages}`, margin, height - 8);
  }
  return Buffer.from(doc.output("arraybuffer"));
}
