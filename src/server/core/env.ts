import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(3000),
  APP_URL: z.string().url().default("http://localhost:5173"),
  CRON_SECRET: z.string().min(16).default("development-cron-secret-change-me"),
  SUPABASE_URL: z.string().url(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(20),
  SUPABASE_STORAGE_BUCKET: z.string().default("documents"),
  OPENAI_API_KEY: z.string().min(10).optional(),
  OPENAI_MODEL: z.string().default("gpt-5-mini"),
  OPENAI_EMBEDDING_MODEL: z.string().default("text-embedding-3-small"),
  AV_DOCUMENT_INTELLIGENCE_ENABLED: z.enum(["true","false"]).default("false").transform(v=>v==="true"),
  AV_DOCUMENT_INTELLIGENCE_URL: z.string().url().default("https://alternativeventures.com.br/api/document-intelligence/intake"),
  AV_DOCUMENT_INTELLIGENCE_KEY: z.string().min(24).optional(),
  // Woovi descontinuará api.openpix.com.br/api.openpix.com e /api/openpix/v1:
  // normaliza env antiga para o domínio novo sem depender de troca manual no painel.
  WOOVI_API_URL: z
    .string()
    .url()
    .default("https://api.woovi.com")
    .transform((value) =>
      value
        .replace(/\/api\/openpix\/v1\/?$/, "")
        .replace(/^https:\/\/api\.openpix\.com(\.br)?/, "https://api.woovi.com")
        .replace(/\/$/, ""),
    ),
  WOOVI_APP_ID: z.string().min(10).optional(),
  WOOVI_WEBHOOK_AUTH_TOKEN: z.string().min(16).optional(),
  RESEND_API_KEY: z.string().optional(),
  EMAIL_FROM: z.string().default("SindCopilot <onboarding@resend.dev>"),
  CONTACT_EMAIL: z.string().email().default("henriquecampos66@gmail.com"),
  NEXOFFICE_BASE_URL: z.string().url().optional(),
  NEXOFFICE_INTERNAL_KEY: z.string().min(24).optional(),
  NEXOFFICE_CONDO_SIGNALS_ENABLED: z.enum(["true","false"]).default("false").transform(v=>v==="true"),
  // Maya (Staff) — Ecossistema Fase 1. Somente servidor, nunca prefixe com VITE_.
  // Sem a service key, POST /api/staff/assistant responde 503 e o front usa o Assistente local.
  STAFF_SINDCOPILOT_ASSISTANT_URL: z.string().url().optional(),
  STAFF_SINDCOPILOT_SERVICE_KEY: z.string().min(24).optional(),
  REVIEW_ACCOUNT_1_EMAIL: z.string().email().optional(),
  REVIEW_ACCOUNT_1_PASSWORD: z.string().min(12).optional(),
  REVIEW_ACCOUNT_2_EMAIL: z.string().email().optional(),
  REVIEW_ACCOUNT_2_PASSWORD: z.string().min(12).optional(),
  REVIEW_ACCOUNT_3_EMAIL: z.string().email().optional(),
  REVIEW_ACCOUNT_3_PASSWORD: z.string().min(12).optional(),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error("Variáveis de ambiente inválidas:", parsed.error.flatten().fieldErrors);
  throw new Error("Configuração de ambiente inválida");
}
export const ENV = parsed.data;