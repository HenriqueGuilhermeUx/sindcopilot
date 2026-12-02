import { PLANS } from "./plans";

/**
 * Catálogo comercial único usado pela landing e pela página de planos.
 * Preços e limites vêm de PLANS, para a vitrine nunca divergir do que é cobrado.
 */

export const CONTACT_EMAIL = "corporate@alternativeventures.com.br";

export type CatalogPlan = {
  key: "starter" | "pro" | "scale";
  name: string;
  priceCents: number | null;
  description: string;
  highlights: string[];
  popular: boolean;
};

export function formatBRL(cents: number) {
  return (cents / 100).toLocaleString("pt-BR", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 });
}

/** Custo mensal por condomínio com a carteira cheia — principal argumento de preço. */
export function pricePerCondominium(key: "starter" | "pro") {
  const plan = PLANS[key];
  return Math.round(Number(plan.priceMonthly) / plan.maxCondominiums);
}

const gb = (bytes: number) => `${Math.round(bytes / 1024 ** 3)} GB`;

export const PLAN_CATALOG: CatalogPlan[] = [
  {
    key: "starter",
    name: PLANS.starter.name,
    priceCents: PLANS.starter.priceMonthly,
    description: `Para síndicos com até ${PLANS.starter.maxCondominiums} condomínios`,
    highlights: [
      `Até ${PLANS.starter.maxCondominiums} condomínios`,
      `${PLANS.starter.maxAssistants} ajudante com acesso`,
      "App no celular + Modo Visita offline",
      "Agenda de compliance com alertas",
      "Assistente de convenções com citação de página",
      `${PLANS.starter.ocrPerMonth} leituras de notas/boletos por mês`,
      `${PLANS.starter.aiPerMonth} consultas à IA por mês`,
      `${PLANS.starter.noticesPerMonth} minutas por mês`,
      `${gb(PLANS.starter.storageBytes)} de documentos`,
      "Relatórios em PDF",
    ],
    popular: false,
  },
  {
    key: "pro",
    name: PLANS.pro.name,
    priceCents: PLANS.pro.priceMonthly,
    description: `Para carteiras de até ${PLANS.pro.maxCondominiums} condomínios`,
    highlights: [
      `Até ${PLANS.pro.maxCondominiums} condomínios`,
      `${PLANS.pro.maxAssistants} ajudantes com acesso`,
      "Tudo do Starter",
      `${PLANS.pro.ocrPerMonth} leituras de notas/boletos por mês`,
      `${PLANS.pro.aiPerMonth} consultas à IA por mês`,
      `${PLANS.pro.noticesPerMonth} minutas por mês`,
      `${gb(PLANS.pro.storageBytes)} de documentos`,
      "Prioridade no suporte",
    ],
    popular: true,
  },
  {
    key: "scale",
    name: PLANS.scale.name,
    priceCents: null,
    description: "Para administradoras e grandes carteiras",
    highlights: [
      "Condomínios sem limite prático",
      `Até ${PLANS.scale.maxAssistants} ajudantes`,
      "Tudo do Pro",
      "Cotas de IA e OCR ampliadas",
      "Onboarding dedicado",
      "Suporte prioritário",
    ],
    popular: false,
  },
];

export const FAQ: { q: string; a: string }[] = [
  {
    q: "Preciso de cartão de crédito para testar?",
    a: "Não. O teste de 7 dias começa no cadastro, sem cartão. Se gostar, você assina por Pix recorrente.",
  },
  {
    q: "Posso cancelar quando quiser?",
    a: "Sim. Você cancela pelo próprio painel, em Planos, sem multa e sem precisar falar com ninguém. O acesso continua até o fim do período já pago.",
  },
  {
    q: "A IA substitui o advogado?",
    a: "Não. O assistente responde com base na convenção, no regimento e nas atas que você enviou, indicando documento e página. As minutas são rascunhos para sua revisão.",
  },
  {
    q: "Funciona no celular e sem internet?",
    a: "Sim. O Modo Visita funciona no celular e mantém o rascunho da vistoria no aparelho quando o sinal cai, em garagem ou subsolo.",
  },
  {
    q: "Meus documentos ficam seguros?",
    a: "Os arquivos ficam em armazenamento privado, separados por conta, e só são acessados pelo servidor depois de validar seu login. Você pode excluir a conta e os arquivos quando quiser, conforme a LGPD.",
  },
  {
    q: "Posso dar acesso para minha equipe?",
    a: "Sim. Convide ajudantes com permissão de edição ou somente leitura, e limite quais condomínios cada um pode ver.",
  },
  {
    q: "Posso trocar de plano depois?",
    a: "Sim. Ao trocar, seu plano atual continua valendo até o primeiro Pix do novo plano ser pago — sem cobrança em dobro.",
  },
];
