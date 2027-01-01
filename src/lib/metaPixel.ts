// Meta Pixel gated: sem VITE_META_PIXEL_ID (ou fora do navegador/app nativo)
// tudo aqui é no-op. O ID é público (vai no HTML), não é segredo.
// Ativação: criar o dataset "SindCopilot Site" no Gerenciador de Eventos,
// setar VITE_META_PIXEL_ID no host e redeployar; verificar PageView +
// CompleteRegistration em "Testar eventos" antes de publicar anúncio.
// Funil medido (sem dado pessoal): PageView -> CompleteRegistration
// (cadastro/trial) -> EmailConfirmed -> FirstCondominiumCreated.
// Leitura: Gerenciador de Eventos da Meta, dataset "SindCopilot Site".
declare global {
  interface Window {
    fbq?: (...args: unknown[]) => void;
    _fbq?: unknown;
  }
}

const PIXEL_ID = (import.meta.env.VITE_META_PIXEL_ID as string | undefined)?.trim();
let initialized = false;

export function initMetaPixel(): void {
  if (initialized || !PIXEL_ID || !/^\d{5,}$/.test(PIXEL_ID)) return;
  if (typeof window === "undefined" || typeof document === "undefined") return;
  initialized = true;
  const fbq = function (...args: unknown[]) {
    const queue = (fbq as unknown as { queue: unknown[] }).queue;
    queue.push(args);
  } as unknown as Window["fbq"] & { queue: unknown[]; loaded: boolean; version: string };
  fbq.queue = [];
  fbq.loaded = true;
  fbq.version = "2.0";
  window.fbq = fbq;
  window._fbq = fbq;
  const script = document.createElement("script");
  script.async = true;
  script.src = "https://connect.facebook.net/en_US/fbevents.js";
  document.head.appendChild(script);
  window.fbq("init", PIXEL_ID);
  window.fbq("track", "PageView");
}

export function trackMetaEvent(event: string, params?: Record<string, unknown>): void {
  if (!initialized || typeof window === "undefined" || !window.fbq) return;
  window.fbq("track", event, params ?? {});
}

export function trackCustomMetaEvent(event: string, params?: Record<string, unknown>): void {
  if (!initialized || typeof window === "undefined" || !window.fbq) return;
  window.fbq("trackCustom", event, params ?? {});
}

// Evento de funil uma única vez por navegador (flag local sem dado pessoal).
// Sem pixel inicializado é no-op e NÃO grava a flag: quando o dataset for
// ligado, o passo ainda conta. Nunca enviar nome/email/CNPJ aqui.
export function trackFunnelOnce(step: string, event: string, params?: Record<string, unknown>): void {
  if (!initialized || typeof window === "undefined" || !window.fbq) return;
  const key = `sind_funnel_${step}`;
  try {
    if (window.localStorage.getItem(key)) return;
    window.localStorage.setItem(key, "1");
  } catch { /* storage indisponível: dispara mesmo assim */ }
  trackCustomMetaEvent(event, params);
}

// Link de confirmação do Supabase volta com type=signup no hash/query.
// Chamar na inicialização (antes do roteador limpar a URL).
export function captureEmailConfirmationFromUrl(): void {
  if (typeof window === "undefined") return;
  const raw = `${window.location.hash} ${window.location.search}`;
  if (/[?&#]type=(signup|email_change|invite)\b/.test(raw) || raw.includes("type=signup")) {
    trackFunnelOnce("email_confirmed", "EmailConfirmed", { content_name: "trial_7_dias" });
  }
}
