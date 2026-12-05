/** Funções puras: status DocWallet → status SindCopilot. */
export type PartyLike = { status: string };

/** Status do pedido no SindCopilot a partir do status DocWallet. */
export function requestStatusFromDocWallet(sig: { status: string; parties: PartyLike[] }): "pending" | "completed" | "declined" | "cancelled" {
  const s = sig.status.toLowerCase();
  if (s === "completed" || s === "signed") return "completed";
  if (s === "cancelled" || s === "canceled") return "cancelled";
  if (s === "declined" || s === "rejected" || sig.parties.some((p) => ["declined", "rejected"].includes(p.status.toLowerCase()))) return "declined";
  if (sig.parties.length && sig.parties.every((p) => p.status.toLowerCase() === "signed")) return "completed";
  return "pending";
}

export function signerStatusFromDocWallet(status: string): "pending" | "viewed" | "signed" | "declined" {
  const s = status.toLowerCase();
  if (s === "signed" || s === "completed") return "signed";
  if (s === "declined" || s === "rejected") return "declined";
  if (s === "viewed" || s === "opened") return "viewed";
  return "pending";
}
