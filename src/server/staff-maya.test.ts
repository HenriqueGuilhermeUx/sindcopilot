import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  STAFF_MAYA_CONTEXT_TEXT_LIMIT,
  STAFF_MAYA_DEFAULT_URL,
  buildMayaContextPayload,
  isStaffMayaNotConfigured,
  parseCondominiumId,
} from "./staff-maya-context";

describe("Maya do SindCopilot — payload de contexto", () => {
  it("monta o contexto operacional sem vazar nada fora dele", () => {
    const payload = buildMayaContextPayload({
      workspaceId: "owner-123",
      workspaceName: "Administradora Exemplo",
      condominiumId: 42,
      condominiumName: "Ed. Atlântico",
      contextText: "CARTEIRA: 3 condomínio(s); 5 obrigação(ões) abertas; 1 atrasada(s).",
      docWalletEnabled: false,
      smartBotsMode: "manual_wa_me",
      modoEnabled: false,
    });
    expect(payload.workspace.id).toBe("owner-123");
    expect(payload.condominium?.id).toBe(42);
    expect(payload.summary).toContain("CARTEIRA: 3 condomínio(s)");
    expect(payload.integrations).toEqual({
      docWalletEnabled: false,
      smartBotsMode: "manual_wa_me",
      modoEnabled: false,
    });
    expect(payload.priorities).toEqual([]);
  });

  it("corta o texto operacional no teto de 6000 caracteres", () => {
    const payload = buildMayaContextPayload({
      workspaceId: "owner-123",
      contextText: "x".repeat(9000),
      docWalletEnabled: false,
      smartBotsMode: "manual_wa_me",
      modoEnabled: false,
    });
    expect(payload.summary.length).toBe(STAFF_MAYA_CONTEXT_TEXT_LIMIT);
  });

  it("omite o condomínio quando a pergunta é sobre a carteira toda", () => {
    const payload = buildMayaContextPayload({
      workspaceId: "owner-123",
      contextText: "CARTEIRA: 3 condomínio(s).",
      docWalletEnabled: false,
      smartBotsMode: "manual_wa_me",
      modoEnabled: false,
    });
    expect(payload.condominium).toBeUndefined();
  });

  it("aponta para a função Staff do SindCopilot por padrão", () => {
    expect(STAFF_MAYA_DEFAULT_URL).toBe(
      "https://app.smartbots.club/.netlify/functions/sindcopilot-assistant",
    );
  });
});

describe("Maya do SindCopilot — validação de entrada", () => {
  it("aceita condomínio ausente e rejeita inválido", () => {
    expect(parseCondominiumId(undefined)).toBeUndefined();
    expect(parseCondominiumId("")).toBeUndefined();
    expect(parseCondominiumId("7")).toBe(7);
    expect(() => parseCondominiumId("0")).toThrow("Condomínio inválido.");
    expect(() => parseCondominiumId("abc")).toThrow("Condomínio inválido.");
  });

  it("detecta só o 503 de Maya não configurada (para cair para o Assistente local)", () => {
    expect(isStaffMayaNotConfigured(503, { error: "staff_maya_not_configured" })).toBe(true);
    expect(isStaffMayaNotConfigured(503, { error: "staff_sindcopilot_bridge_not_configured" })).toBe(true);
    expect(isStaffMayaNotConfigured(502, { error: "staff_maya_not_configured" })).toBe(false);
    expect(isStaffMayaNotConfigured(503, { error: "outro" })).toBe(false);
  });
});

describe("Maya do SindCopilot — fiação no servidor", () => {
  const read = (path: string) => readFileSync(join(__dirname, path), "utf8");

  it("expõe session, context e assistant sob /api/staff", () => {
    const router = read("./staff-maya.ts");
    expect(router).toContain('"/session"');
    expect(router).toContain('"/context"');
    expect(router).toContain('"/assistant"');
    expect(router).toContain("staffMayaRouter");
    expect(router).toContain("buildOperationalContext");
    expect(router).toContain("staff_maya_not_configured");
  });

  it("reusa o contexto operacional e o limite de IA do Assistente 360", () => {
    const router = read("./staff-maya.ts");
    expect(router).toContain("getEntitlements");
    expect(router).toContain('consume(user.accountOwnerId, "ai")');
    expect(router).toContain("createChatMessage");
    expect(router).toContain('type: "ai_query"');
    expect(router).toContain("x-sindcopilot-workspace-id");
  });

  it("nunca envia nada sem aprovação: só responde via Staff, sem rota de envio", () => {
    const router = read("./staff-maya.ts");
    expect(router).not.toMatch(/router\.(post|get|put|delete)\("\/(send|publish|sign|schedule)/);
    expect(router).toContain("Nada é enviado");
  });

  it("declara as envs da Maya e monta o router no servidor", () => {
    expect(read("./core/env.ts")).toContain("STAFF_SINDCOPILOT_SERVICE_KEY");
    expect(read("./core/env.ts")).toContain("STAFF_SINDCOPILOT_ASSISTANT_URL");
    const index = read("./index.ts");
    expect(index).toContain("staffMayaRouter");
    expect(index).toContain('"/api/staff"');
    expect(read("../../.env.example")).toContain("STAFF_SINDCOPILOT_SERVICE_KEY");
  });
});
