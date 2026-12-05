import { describe, expect, it } from "vitest";
import { requestStatusFromDocWallet, signerStatusFromDocWallet } from "./signature-docwallet-status";

const p = (...statuses: string[]) => statuses.map((status) => ({ status }));

describe("status DocWallet → SindCopilot", () => {
  it("conclui quando a DocWallet conclui ou todos assinaram", () => {
    expect(requestStatusFromDocWallet({ status: "completed", parties: p("signed") })).toBe("completed");
    expect(requestStatusFromDocWallet({ status: "pending", parties: p("signed", "signed") })).toBe("completed");
  });
  it("segue pendente enquanto falta alguém", () => {
    expect(requestStatusFromDocWallet({ status: "pending", parties: p("signed", "pending") })).toBe("pending");
    expect(requestStatusFromDocWallet({ status: "pending", parties: [] })).toBe("pending");
  });
  it("recusa e cancelamento", () => {
    expect(requestStatusFromDocWallet({ status: "pending", parties: p("signed", "declined") })).toBe("declined");
    expect(requestStatusFromDocWallet({ status: "cancelled", parties: p("pending") })).toBe("cancelled");
    expect(requestStatusFromDocWallet({ status: "canceled", parties: p("pending") })).toBe("cancelled");
  });
  it("status de cada signatário", () => {
    expect(signerStatusFromDocWallet("SIGNED")).toBe("signed");
    expect(signerStatusFromDocWallet("rejected")).toBe("declined");
    expect(signerStatusFromDocWallet("opened")).toBe("viewed");
    expect(signerStatusFromDocWallet("created")).toBe("pending");
  });
});
