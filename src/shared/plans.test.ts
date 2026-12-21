import { describe, expect, it } from "vitest";
import { PLANS, planLimits } from "./plans";
import { pricePerCondominium } from "./plan-catalog";

describe("plan limits", () => {
  it("keeps paid tiers ordered by capacity", () => {
    expect(PLANS.starter.maxCondominiums).toBeLessThan(PLANS.pro.maxCondominiums);
    expect(PLANS.starter.ocrPerMonth).toBeLessThan(PLANS.pro.ocrPerMonth);
    expect(PLANS.starter.storageBytes).toBeLessThan(PLANS.pro.storageBytes);
  });

  it("provides a usable seven-day trial", () => {
    expect(PLANS.trial.maxCondominiums).toBe(6);
    expect(PLANS.trial.ocrPerMonth).toBeGreaterThan(0);
    expect(planLimits("trial")).toEqual(PLANS.trial);
  });

  it("keeps the decided paid prices (Starter 49,90 / Pro 149,90 / Scale sob consulta)", () => {
    expect(PLANS.starter.priceMonthly).toBe(4990);
    expect(PLANS.pro.priceMonthly).toBe(14990);
    expect(PLANS.scale.priceMonthly).toBeNull();
    // Derivados com a carteira cheia: 4990/6 e 14990/16, arredondados em centavos.
    expect(pricePerCondominium("starter")).toBe(832);
    expect(pricePerCondominium("pro")).toBe(937);
  });

  it("keeps the free plan safely limited", () => {
    expect(PLANS.free.maxCondominiums).toBe(1);
    expect(PLANS.free.maxAssistants).toBe(0);
    expect(PLANS.free.priceMonthly).toBe(0);
  });
});
