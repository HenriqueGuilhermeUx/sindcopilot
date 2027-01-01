// Meta Pixel gated: sem VITE_META_PIXEL_ID (ou fora do navegador/app nativo)
// tudo aqui é no-op. O ID é público (vai no HTML), não é segredo.
// Ativação: criar o dataset "SindCopilot Site" no Gerenciador de Eventos,
// setar VITE_META_PIXEL_ID no host e redeployar; verificar PageView +
// CompleteRegistration em "Testar eventos" antes de publicar anúncio.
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
