import type { PaidPlanKey } from "../../shared/plans";

/**
 * Regras puras de cobrança (sem I/O) para trocas de plano, cancelamento e
 * reconciliação de pagamentos Pix. Mantidas aqui para serem testáveis.
 */

export type BillingSnapshot = {
  plan: string | null;
  wooviStatus: string | null;
  periodEnd: string | null;
  subscriptionId: string | null;
  subscriptionValueCents: number | null;
  cancelAtPeriodEnd: boolean;
  pendingPlan: string | null;
  pendingSubscriptionId: string | null;
  pendingValueCents: number | null;
};

export function isPaidActive(snapshot: BillingSnapshot, now = new Date()) {
  const periodEnd = snapshot.periodEnd ? new Date(snapshot.periodEnd) : null;
  return (
    (snapshot.plan === "starter" || snapshot.plan === "pro") &&
    snapshot.wooviStatus === "active" &&
    !!periodEnd &&
    periodEnd > now
  );
}

export type CheckoutDecision =
  /** Conta sem plano pago em vigor: a nova assinatura substitui a atual imediatamente. */
  | { kind: "replace"; cancelSubscriptionIds: string[] }
  /** Conta com plano pago em vigor: a nova assinatura fica pendente até o primeiro Pix. */
  | { kind: "pending_switch"; cancelSubscriptionIds: string[] }
  | { kind: "reject"; message: string };

export function decideCheckout(snapshot: BillingSnapshot, targetPlan: PaidPlanKey, now = new Date()): CheckoutDecision {
  const active = isPaidActive(snapshot, now);

  if (active && snapshot.plan === targetPlan && !snapshot.cancelAtPeriodEnd) {
    return { kind: "reject", message: `Você já está no plano ${targetPlan === "pro" ? "Pro" : "Starter"}.` };
  }

  if (active) {
    // Uma troca anterior que nunca foi paga não pode continuar gerando cobranças.
    const stale = snapshot.pendingSubscriptionId ? [snapshot.pendingSubscriptionId] : [];
    return { kind: "pending_switch", cancelSubscriptionIds: stale };
  }

  // Sem plano em vigor: qualquer assinatura anterior (pendente, vencida ou pendente de troca)
  // deve ser cancelada para evitar cobranças Pix em duplicidade.
  const stale = [snapshot.subscriptionId, snapshot.pendingSubscriptionId].filter(
    (id): id is string => typeof id === "string" && id.length > 0,
  );
  return { kind: "replace", cancelSubscriptionIds: Array.from(new Set(stale)) };
}

export type PaymentMatch =
  | { kind: "activate_pending" }
  | { kind: "renew_current" }
  | { kind: "mismatch"; message: string };

export function matchCompletedCharge(snapshot: BillingSnapshot, paidValueCents: number, fallbackCurrentValueCents: number): PaymentMatch {
  if (!Number.isFinite(paidValueCents)) {
    return { kind: "mismatch", message: "Valor da cobrança inválido" };
  }
  if (
    snapshot.pendingPlan &&
    snapshot.pendingValueCents != null &&
    Number(snapshot.pendingValueCents) === paidValueCents
  ) {
    return { kind: "activate_pending" };
  }
  const expected = Number(snapshot.subscriptionValueCents || fallbackCurrentValueCents);
  if (paidValueCents === expected) return { kind: "renew_current" };
  return { kind: "mismatch", message: "Valor da cobrança não corresponde ao plano contratado" };
}

export function nextMonthlyPeriod(currentPeriodEnd: string | null | undefined, now = new Date()) {
  const current = currentPeriodEnd ? new Date(currentPeriodEnd) : null;
  const base = current && current > now ? current : now;
  const next = new Date(base);
  next.setUTCMonth(next.getUTCMonth() + 1);
  return next.toISOString();
}

/** Erros do PostgREST/Postgres quando uma coluna ainda não existe (migration não aplicada). */
export function isMissingColumnError(error: { code?: string; message?: string } | null | undefined) {
  if (!error) return false;
  return error.code === "42703" || error.code === "PGRST204" || /column .* does not exist/i.test(error.message || "");
}
