import { describe, expect, it } from "vitest";
import { decideCheckout, isMissingColumnError, matchCompletedCharge, nextMonthlyPeriod, promoAction, type BillingSnapshot } from "./billing-logic";

const now = new Date("2026-12-01T12:00:00Z");
const future = "2026-12-20T12:00:00Z";
const past = "2026-11-20T12:00:00Z";

function snap(partial: Partial<BillingSnapshot> = {}): BillingSnapshot {
  return {
    plan: "free",
    wooviStatus: null,
    periodEnd: null,
    subscriptionId: null,
    subscriptionValueCents: null,
    cancelAtPeriodEnd: false,
    pendingPlan: null,
    pendingSubscriptionId: null,
    pendingValueCents: null,
    ...partial,
  };
}

describe("decideCheckout", () => {
  it("replaces directly when there is no paid plan", () => {
    expect(decideCheckout(snap(), "starter", now)).toEqual({ kind: "replace", cancelSubscriptionIds: [] });
  });

  it("cancels an unpaid previous subscription before creating a new one", () => {
    const decision = decideCheckout(snap({ plan: "starter", wooviStatus: "pending", subscriptionId: "sub_old" }), "pro", now);
    expect(decision).toEqual({ kind: "replace", cancelSubscriptionIds: ["sub_old"] });
  });

  it("cancels an expired subscription so it stops charging", () => {
    const decision = decideCheckout(snap({ plan: "pro", wooviStatus: "active", periodEnd: past, subscriptionId: "sub_old" }), "pro", now);
    expect(decision.kind).toBe("replace");
  });

  it("keeps access and stages an upgrade when the current plan is paid", () => {
    const decision = decideCheckout(snap({ plan: "starter", wooviStatus: "active", periodEnd: future, subscriptionId: "sub_a" }), "pro", now);
    expect(decision).toEqual({ kind: "pending_switch", cancelSubscriptionIds: [] });
  });

  it("cancels a previous pending switch that was never paid", () => {
    const decision = decideCheckout(
      snap({ plan: "starter", wooviStatus: "active", periodEnd: future, subscriptionId: "sub_a", pendingPlan: "pro", pendingSubscriptionId: "sub_p" }),
      "pro",
      now,
    );
    expect(decision).toEqual({ kind: "pending_switch", cancelSubscriptionIds: ["sub_p"] });
  });

  it("rejects buying the same active plan twice", () => {
    const decision = decideCheckout(snap({ plan: "pro", wooviStatus: "active", periodEnd: future, subscriptionId: "sub_a" }), "pro", now);
    expect(decision.kind).toBe("reject");
  });

  it("allows reactivating the same plan after cancellation", () => {
    const decision = decideCheckout(
      snap({ plan: "pro", wooviStatus: "active", periodEnd: future, subscriptionId: "sub_a", cancelAtPeriodEnd: true }),
      "pro",
      now,
    );
    expect(decision.kind).toBe("pending_switch");
  });
});

describe("matchCompletedCharge", () => {
  it("activates a pending switch when the paid value matches it", () => {
    const result = matchCompletedCharge(snap({ plan: "starter", subscriptionValueCents: 7990, pendingPlan: "pro", pendingValueCents: 19900 }), 19900, 7990);
    expect(result.kind).toBe("activate_pending");
  });

  it("renews the current plan when the old subscription is paid", () => {
    const result = matchCompletedCharge(snap({ plan: "starter", subscriptionValueCents: 7990, pendingPlan: "pro", pendingValueCents: 19900 }), 7990, 7990);
    expect(result.kind).toBe("renew_current");
  });

  it("rejects unexpected values", () => {
    expect(matchCompletedCharge(snap({ plan: "starter", subscriptionValueCents: 7990 }), 100, 7990).kind).toBe("mismatch");
  });
});

describe("helpers", () => {
  it("extends from the current period end when still valid", () => {
    expect(nextMonthlyPeriod(future, now)).toBe("2027-01-20T12:00:00.000Z");
    expect(nextMonthlyPeriod(past, now)).toBe("2027-01-01T12:00:00.000Z");
  });

  it("detects missing column errors", () => {
    expect(isMissingColumnError({ code: "42703" })).toBe(true);
    expect(isMissingColumnError({ code: "23505" })).toBe(false);
  });
});

describe("promoAction", () => {
  const base = {
    promoStartedAt: "2025-12-10T12:00:00Z",
    promoMonths: 12,
    promoChargesPaid: 11,
    periodEnd: "2026-12-10T12:00:00Z",
    wooviStatus: "active",
    cancelAtPeriodEnd: false,
    migratedAt: null,
    noticeSentAt: null,
  };

  it("does nothing early in the promotion", () => {
    expect(promoAction({ ...base, promoStartedAt: "2026-06-01T12:00:00Z" }, now)).toBe("none");
  });

  it("notifies about ten days before the promotion ends", () => {
    expect(promoAction({ ...base, periodEnd: "2026-12-20T12:00:00Z" }, now)).toBe("notify");
  });

  it("migrates when the promotion ends and the cycle is about to renew", () => {
    expect(promoAction({ ...base, promoStartedAt: "2025-12-04T12:00:00Z", periodEnd: "2026-12-04T12:00:00Z" }, now)).toBe("migrate");
  });

  it("migrates after all promotional charges were paid", () => {
    expect(promoAction({ ...base, promoChargesPaid: 12, periodEnd: "2026-12-03T12:00:00Z", noticeSentAt: "2026-11-30T12:00:00Z" }, now)).toBe("migrate");
  });

  it("never migrates canceled or already migrated subscriptions", () => {
    expect(promoAction({ ...base, promoChargesPaid: 12, periodEnd: "2026-12-03T12:00:00Z", cancelAtPeriodEnd: true }, now)).toBe("none");
    expect(promoAction({ ...base, promoChargesPaid: 12, periodEnd: "2026-12-03T12:00:00Z", migratedAt: "2026-12-01T00:00:00Z" }, now)).toBe("none");
  });
});
