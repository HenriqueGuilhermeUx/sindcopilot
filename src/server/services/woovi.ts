import crypto from "node:crypto";
import { ENV } from "../core/env";
import { supabaseAdmin } from "../core/supabase";
import { PLANS, type PaidPlanKey } from "../../shared/plans";
import { badRequest, serviceUnavailable } from "../core/errors";
import { recordPartnerPayment, resolvePartnerCheckout } from "./partners";
import { cancelAccountSubscription } from "./account-subscription";
import {
  decideCheckout,
  isMissingColumnError,
  isPaidActive,
  matchCompletedCharge,
  nextMonthlyPeriod,
  promoAction,
  type BillingSnapshot,
} from "./billing-logic";
import { escapeHtml, sendEmail } from "./email";

const WOOVI_PUBLIC_KEY_BASE64 =
  "LS0tLS1CRUdJTiBQVUJMSUMgS0VZLS0tLS0KTUlHZk1BMEdDU3FHU0liM0RRRUJBUVVBQTRHTkFEQ0JpUUtCZ1FDLytOdElranpldnZxRCtJM01NdjNiTFhEdApwdnhCalk0QnNSclNkY2EzcnRBd01jUllZdnhTbmQ3amFnVkxwY3RNaU94UU84aWVVQ0tMU1dIcHNNQWpPL3paCldNS2Jxb0c4TU5waS91M2ZwNnp6MG1jSENPU3FZc1BVVUcxOWJ1VzhiaXM1WloySVpnQk9iV1NwVHZKMGNuajYKSEtCQUE4MkpsbitsR3dTMU13SURBUUFCCi0tLS0tRU5EIFBVQkxJQyBLRVktLS0tLQo=";

function apiUrl(path: string) {
  return `${ENV.WOOVI_API_URL.replace(/\/$/, "")}${path}`;
}

function appId() {
  if (!ENV.WOOVI_APP_ID) throw serviceUnavailable("WOOVI_APP_ID não configurado");
  return ENV.WOOVI_APP_ID;
}

function onlyDigits(value: string | null | undefined) {
  return (value || "").replace(/\D/g, "");
}

async function wooviRequest<T>(path: string, init: RequestInit): Promise<T> {
  const response = await fetch(apiUrl(path), {
    ...init,
    signal: AbortSignal.timeout(20_000),
    headers: {
      Authorization: appId(),
      "Content-Type": "application/json",
      ...(init.headers || {}),
    },
  });
  const text = await response.text();
  let payload: any = {};
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    payload = { raw: text };
  }
  if (!response.ok) {
    const message =
      payload?.errors?.[0]?.message ||
      payload?.error ||
      payload?.message ||
      `Woovi respondeu ${response.status}`;
    throw serviceUnavailable(message);
  }
  return payload as T;
}

export async function checkWooviBillingHealth() {
  if (!ENV.WOOVI_APP_ID) {
    return { configured: false, reachable: false, provider: "woovi" as const };
  }
  try {
    await wooviRequest<any>("/api/v1/subscriptions", { method: "GET" });
    return { configured: true, reachable: true, provider: "woovi" as const };
  } catch (error) {
    console.error("[Woovi health]", error);
    return { configured: true, reachable: false, provider: "woovi" as const };
  }
}

const BILLING_COLUMNS =
  "plan,woovi_status,woovi_current_period_end,woovi_subscription_id,woovi_subscription_value_cents";
const PENDING_COLUMNS =
  "woovi_cancel_at_period_end,woovi_pending_plan,woovi_pending_subscription_id,woovi_pending_value_cents,woovi_pending_correlation_id,woovi_pending_promo";

/**
 * Lê o estado de cobrança da conta. As colunas de troca de plano vêm da migration 0010;
 * se ela ainda não foi aplicada, segue com valores neutros para não derrubar a cobrança.
 */
export async function loadBillingSnapshot(userId: string): Promise<BillingSnapshot & { pendingColumns: boolean; pendingCorrelationId: string | null; pendingPromo: boolean }> {
  const { data: base, error } = await supabaseAdmin.from("users").select(BILLING_COLUMNS).eq("id", userId).single();
  if (error) throw serviceUnavailable(error.message);

  let pending: any = null;
  let pendingColumns = true;
  const pendingResult = await supabaseAdmin.from("users").select(PENDING_COLUMNS).eq("id", userId).single();
  if (pendingResult.error) {
    if (!isMissingColumnError(pendingResult.error)) throw serviceUnavailable(pendingResult.error.message);
    pendingColumns = false;
  } else {
    pending = pendingResult.data;
  }

  return {
    plan: base.plan || "free",
    wooviStatus: base.woovi_status || null,
    periodEnd: base.woovi_current_period_end || null,
    subscriptionId: base.woovi_subscription_id || null,
    subscriptionValueCents: base.woovi_subscription_value_cents ?? null,
    cancelAtPeriodEnd: Boolean(pending?.woovi_cancel_at_period_end),
    pendingPlan: pending?.woovi_pending_plan || null,
    pendingSubscriptionId: pending?.woovi_pending_subscription_id || null,
    pendingValueCents: pending?.woovi_pending_value_cents ?? null,
    pendingCorrelationId: pending?.woovi_pending_correlation_id || null,
    pendingPromo: Boolean(pending?.woovi_pending_promo),
    pendingColumns,
  };
}

/** Cancela assinaturas na Woovi sem interromper o fluxo principal; falhas ficam registradas no log. */
async function cancelSubscriptionsQuietly(ids: string[], context: string) {
  for (const id of ids) {
    try {
      await cancelAccountSubscription(id);
    } catch (error) {
      console.error(`[Woovi cancel:${context}] ${id}`, error);
    }
  }
}

export async function createWooviSubscription(
  userId: string,
  planKey: PaidPlanKey,
  referralCode?: string | null,
) {
  const plan = PLANS[planKey];
  if (!plan.priceMonthly) throw badRequest("Plano inválido");

  const { data: profile, error } = await supabaseAdmin
    .from("users")
    .select("name,email,phone,cpf")
    .eq("id", userId)
    .single();
  if (error) throw serviceUnavailable(error.message);

  const taxID = onlyDigits(profile.cpf);
  const phone = onlyDigits(profile.phone);
  if (!profile.email) throw badRequest("Complete seu e-mail no perfil antes de assinar");
  if (!profile.name) throw badRequest("Complete seu nome no perfil antes de assinar");
  if (taxID.length !== 11 && taxID.length !== 14) {
    throw badRequest("Complete um CPF ou CNPJ válido no perfil antes de assinar");
  }
  if (phone.length < 10) throw badRequest("Complete seu telefone com DDD no perfil antes de assinar");

  const snapshot = await loadBillingSnapshot(userId);
  const decision = decideCheckout(snapshot, planKey);
  if (decision.kind === "reject") throw badRequest(decision.message);
  if (decision.kind === "pending_switch" && !snapshot.pendingColumns) {
    // Sem as colunas de troca, criar outra assinatura geraria cobrança dupla e perda de acesso.
    throw badRequest("A troca de plano com assinatura ativa ainda não está habilitada. Fale com o suporte para mudar de plano.");
  }

  const offer = await resolvePartnerCheckout(userId, planKey, referralCode);
  const dayGenerateCharge = Math.min(new Date().getDate(), 27);
  const subscriptionCorrelationID = `sindcopilot-${userId}-${crypto.randomUUID()}`;

  const result = await wooviRequest<any>("/api/v1/subscriptions", {
    method: "POST",
    body: JSON.stringify({
      value: offer.priceCents,
      name: `SindCopilot ${plan.name}`,
      comment: offer.promoApplied
        ? "SindCopilot Starter — oferta exclusiva de parceiro por 12 meses"
        : `SindCopilot ${plan.name}`,
      dayGenerateCharge,
      frequency: "MONTHLY",
      type: "RECURRENT",
      ...(offer.promoApplied ? { installmentCount: 12 } : {}),
      correlationID: subscriptionCorrelationID,
      customer: {
        name: profile.name,
        email: profile.email,
        phone: phone.startsWith("55") ? phone : `55${phone}`,
        taxID,
        correlationID: userId,
      },
    }),
  });

  const subscription = result?.subscription;
  if (!subscription?.globalID) {
    throw serviceUnavailable("A Woovi não retornou o identificador da assinatura");
  }

  if (decision.kind === "pending_switch") {
    // Plano atual continua valendo; a troca só acontece quando o primeiro Pix do novo plano for pago.
    const { error: pendingError } = await supabaseAdmin
      .from("users")
      .update({
        woovi_pending_plan: planKey,
        woovi_pending_subscription_id: subscription.globalID,
        woovi_pending_correlation_id: subscriptionCorrelationID,
        woovi_pending_value_cents: offer.priceCents,
        woovi_pending_promo: offer.promoApplied,
        woovi_pending_created_at: new Date().toISOString(),
      })
      .eq("id", userId);
    if (pendingError) {
      await cancelSubscriptionsQuietly([subscription.globalID], "rollback-pending");
      throw serviceUnavailable(pendingError.message);
    }
  } else {
    const { error: updateError } = await supabaseAdmin
      .from("users")
      .update({
        plan: planKey,
        woovi_subscription_id: subscription.globalID,
        woovi_subscription_correlation_id: subscriptionCorrelationID,
        woovi_subscription_value_cents: offer.priceCents,
        woovi_promo_started_at: offer.promoApplied ? new Date().toISOString() : null,
        woovi_promo_months: offer.promoApplied ? 12 : null,
        woovi_regular_price_cents: offer.promoApplied ? PLANS.starter.priceMonthly : null,
        woovi_status: "pending",
        woovi_current_period_end: null,
        ...(snapshot.pendingColumns
          ? {
              woovi_pending_plan: null,
              woovi_pending_subscription_id: null,
              woovi_pending_correlation_id: null,
              woovi_pending_value_cents: null,
              woovi_pending_promo: false,
              woovi_pending_created_at: null,
              woovi_cancel_at_period_end: false,
              woovi_canceled_at: null,
              woovi_promo_charges_paid: 0,
              woovi_promo_notice_sent_at: null,
              woovi_promo_migrated_at: null,
            }
          : {}),
      })
      .eq("id", userId);
    if (updateError) {
      await cancelSubscriptionsQuietly([subscription.globalID], "rollback-replace");
      throw serviceUnavailable(updateError.message);
    }
  }

  // Só depois de gravar a nova assinatura: encerra as antigas que ainda gerariam cobrança Pix.
  await cancelSubscriptionsQuietly(
    decision.cancelSubscriptionIds.filter(id => id !== subscription.globalID),
    "checkout",
  );

  return {
    subscriptionId: subscription.globalID as string,
    status: "pending" as const,
    switchPending: decision.kind === "pending_switch",
    dayGenerateCharge: subscription.dayGenerateCharge ?? dayGenerateCharge,
    priceCents: offer.priceCents,
    promoApplied: offer.promoApplied,
    message: "Assinatura criada. A Woovi enviará a cobrança Pix pelos dados cadastrados.",
    paymentLinkUrl:
      result?.charge?.paymentLinkUrl ||
      subscription?.charge?.paymentLinkUrl ||
      result?.paymentLinkUrl ||
      null,
  };
}

/**
 * Cancelamento pelo próprio titular: encerra a recorrência na Woovi e mantém o acesso
 * até o fim do período já pago.
 */
export async function cancelWooviSubscription(userId: string, reason?: string | null) {
  const snapshot = await loadBillingSnapshot(userId);
  const ids = [snapshot.subscriptionId, snapshot.pendingSubscriptionId].filter(
    (id): id is string => typeof id === "string" && id.length > 0,
  );
  if (!ids.length) throw badRequest("Nenhuma assinatura ativa para cancelar.");

  // A assinatura principal precisa ser cancelada com sucesso; a pendente é melhor-esforço.
  if (snapshot.subscriptionId) {
    try {
      await cancelAccountSubscription(snapshot.subscriptionId);
    } catch (error: any) {
      console.error("[Woovi cancel:self-service]", error);
      throw serviceUnavailable("Não foi possível cancelar na Woovi agora. Tente novamente em alguns minutos ou fale com o suporte.");
    }
  }
  if (snapshot.pendingSubscriptionId) await cancelSubscriptionsQuietly([snapshot.pendingSubscriptionId], "self-service-pending");

  const paidActive = isPaidActive(snapshot);
  const accessUntil = paidActive ? snapshot.periodEnd : null;
  const now = new Date().toISOString();

  const update: Record<string, unknown> = paidActive
    ? {}
    : { woovi_status: "canceled" };
  if (snapshot.pendingColumns) {
    Object.assign(update, {
      woovi_cancel_at_period_end: paidActive,
      woovi_canceled_at: now,
      woovi_pending_plan: null,
      woovi_pending_subscription_id: null,
      woovi_pending_correlation_id: null,
      woovi_pending_value_cents: null,
      woovi_pending_promo: false,
      woovi_pending_created_at: null,
    });
  }
  if (Object.keys(update).length) {
    const { error } = await supabaseAdmin.from("users").update(update).eq("id", userId);
    if (error) throw serviceUnavailable(error.message);
  }

  const { error: logError } = await supabaseAdmin.from("billing_cancellations").insert({
    user_id: userId,
    subscription_id: snapshot.subscriptionId,
    plan: snapshot.plan,
    reason: reason ? String(reason).slice(0, 1000) : null,
    access_until: accessUntil,
  });
  if (logError) console.error("[Billing cancellation log]", logError);

  return { cancelled: true as const, accessUntil };
}

export function verifyWooviWebhook(rawBody: Buffer, signature: string) {
  const publicKey = Buffer.from(WOOVI_PUBLIC_KEY_BASE64, "base64").toString("ascii");
  const verify = crypto.createVerify("sha256");
  verify.update(rawBody);
  verify.end();
  return verify.verify(publicKey, signature, "base64");
}

function getCharge(payload: any) {
  return payload?.charge || payload?.pix?.charge || null;
}

function makeEventId(payload: any) {
  const charge = getCharge(payload) || {};
  const identity =
    charge.globalID ||
    charge.transactionID ||
    charge.identifier ||
    charge.correlationID ||
    crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex");
  return `${payload?.event || "WOOVI:UNKNOWN"}:${identity}`;
}

async function findOwner(payload: any) {
  const charge = getCharge(payload) || {};
  const customer = charge.customer || payload?.pix?.customer || {};
  const correlationID = customer.correlationID;
  const columns =
    "id,plan,woovi_status,woovi_current_period_end,woovi_subscription_value_cents";

  if (typeof correlationID === "string" && correlationID.length > 20) {
    const { data } = await supabaseAdmin
      .from("users")
      .select(columns)
      .eq("id", correlationID)
      .maybeSingle();
    if (data) return data;
  }

  const email = customer.email;
  if (typeof email === "string" && email.includes("@")) {
    const { data } = await supabaseAdmin
      .from("users")
      .select(columns)
      .eq("email", email)
      .maybeSingle();
    if (data) return data;
  }
  return null;
}

export async function processWooviEvent(payload: any) {
  const eventId = makeEventId(payload);
  const eventType = String(payload?.event || "WOOVI:UNKNOWN");

  const { data: existing } = await supabaseAdmin
    .from("woovi_events")
    .select("status")
    .eq("id", eventId)
    .maybeSingle();
  if (existing?.status === "processed") return { duplicate: true };

  await supabaseAdmin.from("woovi_events").upsert(
    { id: eventId, event_type: eventType, payload, status: "processing" },
    { onConflict: "id" },
  );

  try {
    const owner = await findOwner(payload);
    const charge = getCharge(payload);

    if (eventType === "OPENPIX:CHARGE_COMPLETED") {
      if (!owner) throw badRequest("Usuário da cobrança não encontrado");
      const snapshot = await loadBillingSnapshot(owner.id);
      const fallbackValue =
        snapshot.plan === "starter" || snapshot.plan === "pro"
          ? Number(PLANS[snapshot.plan as PaidPlanKey].priceMonthly)
          : NaN;
      const paidValue = Number(charge?.value);
      const match = matchCompletedCharge(snapshot, paidValue, fallbackValue);

      if (match.kind === "activate_pending") {
        const pendingPlan = snapshot.pendingPlan as PaidPlanKey;
        const { error } = await supabaseAdmin
          .from("users")
          .update({
            plan: pendingPlan,
            woovi_subscription_id: snapshot.pendingSubscriptionId,
            woovi_subscription_correlation_id: snapshot.pendingCorrelationId,
            woovi_subscription_value_cents: snapshot.pendingValueCents,
            woovi_promo_started_at: snapshot.pendingPromo ? new Date().toISOString() : null,
            woovi_promo_months: snapshot.pendingPromo ? 12 : null,
            woovi_regular_price_cents: snapshot.pendingPromo ? PLANS.starter.priceMonthly : null,
            woovi_status: "active",
            woovi_current_period_end: nextMonthlyPeriod(snapshot.periodEnd),
            woovi_pending_plan: null,
            woovi_pending_subscription_id: null,
            woovi_pending_correlation_id: null,
            woovi_pending_value_cents: null,
            woovi_pending_promo: false,
            woovi_pending_created_at: null,
            woovi_cancel_at_period_end: false,
            woovi_canceled_at: null,
            woovi_promo_charges_paid: snapshot.pendingPromo ? 1 : 0,
            woovi_promo_notice_sent_at: null,
            woovi_promo_migrated_at: null,
          })
          .eq("id", owner.id);
        if (error) throw serviceUnavailable(error.message);
        if (snapshot.subscriptionId && snapshot.subscriptionId !== snapshot.pendingSubscriptionId) {
          await cancelSubscriptionsQuietly([snapshot.subscriptionId], "plan-switch");
        }
      } else if (match.kind === "renew_current") {
        if (snapshot.plan !== "starter" && snapshot.plan !== "pro") {
          throw badRequest("Plano pendente inválido");
        }
        const { error } = await supabaseAdmin
          .from("users")
          .update({
            woovi_status: "active",
            woovi_current_period_end: nextMonthlyPeriod(snapshot.periodEnd),
          })
          .eq("id", owner.id);
        if (error) throw serviceUnavailable(error.message);
        if (snapshot.pendingColumns) await countPromoCharge(owner.id);
      } else {
        throw badRequest(match.message);
      }

      await recordPartnerPayment(owner.id, eventId, paidValue);
    } else if (eventType === "OPENPIX:CHARGE_EXPIRED" && owner) {
      const periodEnd = owner.woovi_current_period_end
        ? new Date(owner.woovi_current_period_end)
        : null;
      if (!periodEnd || periodEnd <= new Date()) {
        const { error } = await supabaseAdmin
          .from("users")
          .update({ woovi_status: "past_due" })
          .eq("id", owner.id);
        if (error) throw serviceUnavailable(error.message);
      }
    }

    await supabaseAdmin
      .from("woovi_events")
      .update({
        status: "processed",
        processed_at: new Date().toISOString(),
        error_message: null,
      })
      .eq("id", eventId);

    return { duplicate: false };
  } catch (error: any) {
    await supabaseAdmin
      .from("woovi_events")
      .update({
        status: "failed",
        error_message: error?.message || "erro",
      })
      .eq("id", eventId);
    throw error;
  }
}


/** Conta cada Pix pago de uma assinatura promocional (base para migrar ao preço cheio). */
async function countPromoCharge(userId: string) {
  const { data, error } = await supabaseAdmin
    .from("users")
    .select("woovi_promo_months,woovi_promo_charges_paid")
    .eq("id", userId)
    .single();
  if (error || !data?.woovi_promo_months) return;
  const { error: updateError } = await supabaseAdmin
    .from("users")
    .update({ woovi_promo_charges_paid: Number(data.woovi_promo_charges_paid || 0) + 1 })
    .eq("id", userId);
  if (updateError) console.error("[Woovi promo counter]", updateError);
}

const brl = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/**
 * Rotina diária: avisa quem está perto do fim da oferta promocional e, no fim das
 * cobranças promocionais, troca a assinatura Woovi pela de preço cheio, sem interromper o acesso.
 */
export async function runPromoMigrationSweep(now = new Date()) {
  if (!ENV.WOOVI_APP_ID) return { skipped: "WOOVI_APP_ID ausente", notified: 0, migrated: 0, failed: 0 };

  const { data: rows, error } = await supabaseAdmin
    .from("users")
    .select(
      "id,name,email,phone,cpf,plan,woovi_status,woovi_current_period_end,woovi_subscription_id,woovi_promo_started_at,woovi_promo_months,woovi_regular_price_cents,woovi_promo_charges_paid,woovi_cancel_at_period_end,woovi_promo_notice_sent_at,woovi_promo_migrated_at",
    )
    .not("woovi_promo_months", "is", null)
    .is("woovi_promo_migrated_at", null)
    .eq("woovi_status", "active");
  if (error) {
    if (isMissingColumnError(error)) return { skipped: "migration 0010 pendente", notified: 0, migrated: 0, failed: 0 };
    throw serviceUnavailable(error.message);
  }

  let notified = 0;
  let migrated = 0;
  let failed = 0;

  for (const user of rows || []) {
    const plan = user.plan as PaidPlanKey;
    const regularCents = Number(user.woovi_regular_price_cents || (plan === "starter" || plan === "pro" ? PLANS[plan].priceMonthly : 0));
    const action = promoAction(
      {
        promoStartedAt: user.woovi_promo_started_at,
        promoMonths: user.woovi_promo_months,
        promoChargesPaid: Number(user.woovi_promo_charges_paid || 0),
        periodEnd: user.woovi_current_period_end,
        wooviStatus: user.woovi_status,
        cancelAtPeriodEnd: Boolean(user.woovi_cancel_at_period_end),
        migratedAt: user.woovi_promo_migrated_at,
        noticeSentAt: user.woovi_promo_notice_sent_at,
      },
      now,
    );

    try {
      if (action === "notify") {
        if (user.email) {
          await sendEmail({
            to: user.email,
            subject: "Sua condição promocional do SindCopilot está terminando",
            html: `<p>Olá, ${escapeHtml(user.name || "síndico")}!</p><p>As cobranças promocionais do seu plano ${escapeHtml(PLANS[plan]?.name || "")} estão chegando ao fim. A partir do próximo ciclo, a mensalidade passa a ser de <strong>${brl(regularCents)}</strong>, sem nenhuma ação da sua parte e sem interromper o acesso.</p><p>Se preferir não continuar, você pode cancelar em <a href="${ENV.APP_URL}/planos">Planos</a> a qualquer momento.</p><p>Obrigado por estar com a gente desde o início.<br/>Equipe SindCopilot</p>`,
          });
        }
        await supabaseAdmin.from("users").update({ woovi_promo_notice_sent_at: now.toISOString() }).eq("id", user.id);
        notified += 1;
        continue;
      }
      if (action !== "migrate") continue;
      if (plan !== "starter" && plan !== "pro") continue;

      const taxID = onlyDigits(user.cpf);
      const phone = onlyDigits(user.phone);
      const periodEnd = user.woovi_current_period_end ? new Date(user.woovi_current_period_end) : now;
      const dayGenerateCharge = Math.min(periodEnd.getUTCDate(), 27);
      const correlationID = `sindcopilot-${user.id}-${crypto.randomUUID()}`;
      const result = await wooviRequest<any>("/api/v1/subscriptions", {
        method: "POST",
        body: JSON.stringify({
          value: regularCents,
          name: `SindCopilot ${PLANS[plan].name}`,
          comment: `SindCopilot ${PLANS[plan].name}`,
          dayGenerateCharge,
          frequency: "MONTHLY",
          type: "RECURRENT",
          correlationID,
          customer: {
            name: user.name,
            email: user.email,
            phone: phone.startsWith("55") ? phone : `55${phone}`,
            taxID,
            correlationID: user.id,
          },
        }),
      });
      const subscriptionId = result?.subscription?.globalID;
      if (!subscriptionId) throw new Error("Woovi não retornou a nova assinatura");

      const { error: updateError } = await supabaseAdmin
        .from("users")
        .update({
          woovi_subscription_id: subscriptionId,
          woovi_subscription_correlation_id: correlationID,
          woovi_subscription_value_cents: regularCents,
          woovi_promo_migrated_at: now.toISOString(),
          woovi_promo_started_at: null,
          woovi_promo_months: null,
          woovi_regular_price_cents: null,
        })
        .eq("id", user.id);
      if (updateError) {
        await cancelSubscriptionsQuietly([subscriptionId], "promo-rollback");
        throw new Error(updateError.message);
      }
      if (user.woovi_subscription_id && user.woovi_subscription_id !== subscriptionId) {
        await cancelSubscriptionsQuietly([user.woovi_subscription_id], "promo-end");
      }
      migrated += 1;
    } catch (sweepError) {
      failed += 1;
      console.error(`[Promo sweep] ${user.id}`, sweepError);
    }
  }

  return { notified, migrated, failed };
}
