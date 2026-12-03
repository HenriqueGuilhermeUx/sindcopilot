import { describe, expect, it } from "vitest";
import {
  canSignNow,
  isValidCpf,
  maskCpf,
  maskEmail,
  newOtp,
  newSignerToken,
  nextSignersToNotify,
  otpMatches,
  parseSignatureImage,
  requestStatusAfter,
  sha256,
  typedNameMatches,
  type SignerState,
} from "./signature-logic";

// PNG 1x1 válido (assinatura mínima), repetido para passar do tamanho mínimo.
const PNG_HEADER = "89504e470d0a1a0a";
const pngDataUrl = (bytes: number) => {
  const buf = Buffer.alloc(bytes, 1);
  Buffer.from(PNG_HEADER, "hex").copy(buf, 0);
  return `data:image/png;base64,${buf.toString("base64")}`;
};

describe("assinatura eletrônica — regras", () => {
  it("valida CPF pelos dígitos verificadores", () => {
    expect(isValidCpf("529.982.247-25")).toBe(true);
    expect(isValidCpf("52998224725")).toBe(true);
    expect(isValidCpf("529.982.247-24")).toBe(false);
    expect(isValidCpf("111.111.111-11")).toBe(false);
    expect(isValidCpf("123")).toBe(false);
  });

  it("mascara CPF e e-mail para exibição", () => {
    expect(maskCpf("52998224725")).toBe("***.982.247-**");
    expect(maskCpf("1")).toBeNull();
    expect(maskEmail("fornecedor@empresa.com.br")).toBe("fo********@empresa.com.br");
  });

  it("guarda apenas o hash do token do link", () => {
    const { token, tokenHash } = newSignerToken();
    expect(token.length).toBeGreaterThanOrEqual(40);
    expect(tokenHash).toBe(sha256(token));
    expect(tokenHash).not.toContain(token);
  });

  it("confere o código de verificação", () => {
    const { code, otpHash } = newOtp();
    expect(code).toMatch(/^\d{6}$/);
    expect(otpMatches(code, otpHash)).toBe(true);
    expect(otpMatches(code === "000000" ? "000001" : "000000", otpHash)).toBe(false);
    expect(otpMatches("abc", otpHash)).toBe(false);
    expect(otpMatches(code, null)).toBe(false);
  });

  it("aceita o nome digitado sem acentos e com nomes do meio abreviados", () => {
    expect(typedNameMatches("joao da silva", "João da Silva")).toBe(true);
    expect(typedNameMatches("Maria Souza", "Maria Aparecida Souza")).toBe(true);
    expect(typedNameMatches("Maria Lima", "Maria Aparecida Souza")).toBe(false);
    expect(typedNameMatches("", "Maria")).toBe(false);
  });

  it("valida a imagem da rubrica", () => {
    expect(parseSignatureImage(pngDataUrl(1000)).sha256).toHaveLength(64);
    expect(() => parseSignatureImage("data:image/jpeg;base64,AAAA")).toThrow();
    expect(() => parseSignatureImage(pngDataUrl(50))).toThrow(/vazia/);
    expect(() => parseSignatureImage(pngDataUrl(300 * 1024))).toThrow(/grande/);
    const notPng = `data:image/png;base64,${Buffer.alloc(1000, 7).toString("base64")}`;
    expect(() => parseSignatureImage(notPng)).toThrow(/inválida/);
  });

  it("respeita a ordem no fluxo sequencial", () => {
    const signers: SignerState[] = [
      { id: 1, signOrder: 1, status: "signed" },
      { id: 2, signOrder: 2, status: "viewed" },
      { id: 3, signOrder: 3, status: "pending" },
    ];
    expect(canSignNow(signers, 2, true)).toBe(true);
    expect(canSignNow(signers, 3, true)).toBe(false);
    expect(canSignNow(signers, 3, false)).toBe(true);
    expect(canSignNow(signers, 1, false)).toBe(false);
    expect(nextSignersToNotify(signers, true).map((s) => s.id)).toEqual([2]);
    expect(nextSignersToNotify(signers, false).map((s) => s.id)).toEqual([2, 3]);
  });

  it("calcula o status final da solicitação", () => {
    expect(requestStatusAfter([{ id: 1, signOrder: 1, status: "signed" }, { id: 2, signOrder: 1, status: "signed" }])).toBe("completed");
    expect(requestStatusAfter([{ id: 1, signOrder: 1, status: "signed" }, { id: 2, signOrder: 1, status: "declined" }])).toBe("declined");
    expect(requestStatusAfter([{ id: 1, signOrder: 1, status: "signed" }, { id: 2, signOrder: 1, status: "viewed" }])).toBe("pending");
    expect(requestStatusAfter([])).toBe("pending");
  });
});
