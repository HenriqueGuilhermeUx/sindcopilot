import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  checkDocWalletQuota, createDocWalletDocument, createDocWalletSignature,
  docWalletHiddenEnabled, docWalletIdempotencyKey, getDocWalletUsage,
  parseDocWalletWebhook, processDocWalletWebhookOnce, verifyDocWalletWebhook,
  DOCWALLET_PLAN_LIMITS,
} from "./docwallet-hidden";

// Contrato REAL docwallet-backend #41 (dw_service_api.py), mockado.
// Chave dummy de teste (montada em runtime; nao e segredo real).
const env = {
  DOCWALLET_HIDDEN_ENABLED: "true",
  DOCWALLET_BASE_URL: "https://dw.example",
  DOCWALLET_API_KEY: ["dwsk", "test", "only"].join("_"),
};
const sigInput = {
  externalRef: "ata-1", workspaceRef: "condo-7", planCode: "pro" as const, title: "Ata",
  contentText: "texto da ata",
  parties: [{ name: "Ana", email: "ANA@example.com" }],
  signatureMode: "electronic" as const,
};
const jsonRes = (body: unknown, status = 201) => new Response(JSON.stringify(body),
  { status, headers: { "content-type": "application/json" } });

describe("DocWallet escondido SindCopilot (contrato real #41)", () => {
  it("desligado: nao chama a rede", async () => {
    const fetchFn = vi.fn();
    expect(docWalletHiddenEnabled({})).toBe(false);
    await expect(createDocWalletSignature(sigInput, { env: {}, fetchFn: fetchFn as any }))
      .rejects.toMatchObject({ code: "disabled" });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("ligado sem chave: fail-closed not_configured", async () => {
    await expect(createDocWalletSignature(sigInput, { env: { DOCWALLET_HIDDEN_ENABLED: "true" } }))
      .rejects.toMatchObject({ code: "not_configured" });
  });

  it("assinatura texto: POST /signatures com content, sem header de produto/workspace", async () => {
    const fetchFn = vi.fn(async () => jsonRes({ success: true, signature: {
      id: "s1", title: "Ata", status: "pending", mode: "electronic",
      source: { kind: "text_fallback" },
      parties: [{ id: "p1", name: "Ana", email: "ana@example.com", url: "/sign/codigo" }],
    } }));
    const out = await createDocWalletSignature(sigInput, { env, fetchFn: fetchFn as any });
    expect(out.signatureId).toBe("s1");
    expect(out.sourceKind).toBe("text_fallback");
    expect(out.parties[0].signUrl).toBe("https://dw.example/sign/codigo");
    const [url, init]: any[] = fetchFn.mock.calls[0] as any;
    expect(url).toBe("https://dw.example/api/service/v1/signatures");
    expect(init.headers.authorization).toBe(`Bearer ${env.DOCWALLET_API_KEY}`);
    expect(init.headers["x-docwallet-product"]).toBeUndefined();
    expect(init.headers["idempotency-key"]).toBe("sindcopilot:condo-7:sig:ata-1");
    const sent = JSON.parse(init.body);
    expect(sent).toMatchObject({ title: "Ata", content: "texto da ata", signature_mode: "electronic" });
    expect(sent.workspace_ref).toBe("sindcopilot:condo-7");
    expect(sent.workspace_limits).toEqual(
      { documents: 1000, electronic_signatures: 40, icp_signatures: 12 });
    expect(sent.file_base64).toBeUndefined();
    expect(sent.parties).toEqual([{ name: "Ana", email: "ana@example.com" }]);
  });

  it("assinatura PDF real: pdf_base64 + filename", async () => {
    const fetchFn = vi.fn(async () => jsonRes({ success: true, signature: {
      id: "s2", title: "Contrato", status: "pending", mode: "icp",
      source: { kind: "uploaded_pdf", filename: "c.pdf", sha256: "ab" }, parties: [],
    } }));
    const out = await createDocWalletSignature(
      { ...sigInput, contentText: undefined, pdfBase64: "JVBERi0=", filename: "c.pdf", signatureMode: "icp" },
      { env, fetchFn: fetchFn as any });
    expect(out.sourceKind).toBe("uploaded_pdf");
    const sent = JSON.parse((fetchFn.mock.calls[0] as any)[1].body);
    expect(sent.pdf_base64).toBe("JVBERi0=");
    expect(sent.content).toBeUndefined();
  });

  it("documento e chamada separada e nao devolve assinatura", async () => {
    const fetchFn = vi.fn(async () => jsonRes({ success: true, document: {
      id: "d1", title: "Ata", filename: "ata.txt", sha256: "ff", sizeBytes: 12,
      externalRef: "condo-7:ata-1",
    } }));
    const out = await createDocWalletDocument(
      { externalRef: "ata-1", workspaceRef: "condo-7", planCode: "pro" as const, title: "Ata", contentText: "texto" },
      { env, fetchFn: fetchFn as any });
    expect(out).toMatchObject({ documentId: "d1", sha256: "ff", externalRef: "condo-7:ata-1" });
    expect((fetchFn.mock.calls[0] as any)[0]).toBe("https://dw.example/api/service/v1/documents");
  });

  it("402 service_quota vira quota_exceeded com limit", async () => {
    const fetchFn = vi.fn(async () => jsonRes(
      { success: false, error: "Quota de icp...", code: "service_quota", scope: "workspace",
        metric: "icp_signatures", limit: 12, used: 12,
        workspace_ref: "sindcopilot:condo-7", period: "2026-12" }, 402));
    await expect(createDocWalletSignature(
      { ...sigInput, signatureMode: "icp", contentText: undefined, pdfBase64: "JVBERi0=" },
      { env, fetchFn: fetchFn as any }))
      .rejects.toMatchObject({ code: "quota_exceeded",
        quota: { scope: "workspace", metric: "icp_signatures", limit: 12, used: 12 } });
  });

  it("erros reais: 401/403/404/409/400 mapeados", async () => {
    for (const [status, code] of [[401, "auth"], [403, "forbidden"], [404, "not_found"],
      [409, "idempotency_conflict"], [400, "validation"]] as const) {
      const fetchFn = vi.fn(async () => jsonRes({ success: false, error: "x" }, status));
      await expect(createDocWalletSignature(sigInput, { env, fetchFn: fetchFn as any }))
        .rejects.toMatchObject({ code, status });
    }
  });

  it("validacao local: texto+PDF juntos e parte sem contato falham sem rede", async () => {
    const fetchFn = vi.fn();
    await expect(createDocWalletSignature(
      { ...sigInput, pdfBase64: "JVBERi0=" }, { env, fetchFn: fetchFn as any }))
      .rejects.toMatchObject({ code: "validation" });
    await expect(createDocWalletSignature(
      { ...sigInput, parties: [{ name: "Ana" }] }, { env, fetchFn: fetchFn as any }))
      .rejects.toMatchObject({ code: "validation" });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("usage: GET por workspace/periodo", async () => {
    const fetchFn = vi.fn(async () => jsonRes({ success: true, product: "sindcopilot",
      originPlan: "team", period: "2026-12",
      usage: { documents: 3, signatures: 2, icp: 1, whatsapp: 0 },
      quotas: { documents: 2000, signatures: 100, icp: 25, whatsapp: 1500 } }, 200));
    const out = await getDocWalletUsage({ env, fetchFn: fetchFn as any, workspaceRef: "condo-7", period: "2026-12" });
    expect(out.usage.icp).toBe(1);
    expect((fetchFn.mock.calls[0] as any)[0]).toBe("https://dw.example/api/service/v1/usage?workspace_ref=sindcopilot%3Acondo-7&period=2026-12");
  });

  it("idempotency-key longa vira hash <=180", () => {
    expect(docWalletIdempotencyKey("condo-1", "x".repeat(300)).length).toBeLessThanOrEqual(180);
  });

  it("quota local: bloqueia no teto e avisa em 80%", () => {
    const plan = "pro" as const;
    const limit = DOCWALLET_PLAN_LIMITS[plan].icpSignatures;
    const usage = { documents: 0, electronicSignatures: 0, icpSignatures: limit };
    expect(checkDocWalletQuota(plan, usage, "icp").allowed).toBe(false);
    expect(checkDocWalletQuota(plan, { ...usage, icpSignatures: Math.ceil(limit * 0.8) }, "icp").warn80).toBe(true);
  });

  it("webhook HMAC real + parse so signature.completed", () => {
    const secret = "a".repeat(64);
    const body = JSON.stringify({ eventId: "signature.completed:s1", type: "signature.completed",
      product: "sindcopilot", signature: { id: "s1", title: "Ata", status: "completed",
        finalHash: "ff", completedAt: "2026-12-11 12:00:00" } });
    const t = 1_800_000_000;
    const sig = createHmac("sha256", secret).update(`${t}.${body}`).digest("hex");
    expect(verifyDocWalletWebhook(body, `t=${t},v1=${sig}`, secret, t)).toBe(true);
    expect(verifyDocWalletWebhook(body + " ", `t=${t},v1=${sig}`, secret, t)).toBe(false);
    expect(verifyDocWalletWebhook(body, `t=${t},v1=${sig}`, secret, t + 3600)).toBe(false);
    expect(parseDocWalletWebhook(body)?.signature.id).toBe("s1");
    expect(parseDocWalletWebhook(JSON.stringify({ type: "document.created" }))).toBeNull();
  });
  it("ICP sem PDF recusado sem rede; dedupe replay nao reprocessa", async () => {
    const fetchFn = vi.fn();
    await expect(createDocWalletSignature(
      { ...sigInput, contentText: undefined, signatureMode: "icp" }, { env, fetchFn: fetchFn as any }))
      .rejects.toMatchObject({ code: "validation" });
    expect(fetchFn).not.toHaveBeenCalled();
    const seen = new Set<string>(); let processed = 0;
    const store = { claim: async (id: string) => !seen.has(id) && (seen.add(id), true) };
    await processDocWalletWebhookOnce("e1", store, async () => { processed++; });
    const replay = await processDocWalletWebhookOnce("e1", store, async () => { processed++; });
    expect(replay.duplicate).toBe(true); expect(processed).toBe(1);
  });
});
