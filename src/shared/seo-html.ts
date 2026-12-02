import { CONTACT_EMAIL, FAQ, PLAN_CATALOG, formatBRL, pricePerCondominium } from "./plan-catalog";

/**
 * HTML estático da landing, injetado no index.html durante o build web.
 * Buscadores, prévias de link (WhatsApp, LinkedIn) e crawlers de IA leem este conteúdo
 * sem executar JavaScript. O React substitui o bloco ao montar a aplicação.
 */

export const SITE_URL = "https://sindcopilot.com";

function esc(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function seoJsonLd() {
  const offers = PLAN_CATALOG.filter(plan => plan.priceCents).map(plan => ({
    "@type": "Offer",
    name: `SindCopilot ${plan.name}`,
    price: (Number(plan.priceCents) / 100).toFixed(2),
    priceCurrency: "BRL",
    url: `${SITE_URL}/#planos`,
    category: "subscription",
  }));

  const graph = [
    {
      "@type": "Organization",
      "@id": `${SITE_URL}/#organization`,
      name: "SindCopilot",
      url: SITE_URL,
      logo: `${SITE_URL}/app-icon-512.png`,
      email: CONTACT_EMAIL,
    },
    {
      "@type": "SoftwareApplication",
      name: "SindCopilot",
      applicationCategory: "BusinessApplication",
      operatingSystem: "Web, Android, iOS (PWA)",
      inLanguage: "pt-BR",
      description:
        "Software para síndicos profissionais: gestão de vários condomínios, agenda de compliance, OCR de notas fiscais, assistente de convenções com IA e Modo Visita offline no celular.",
      url: SITE_URL,
      publisher: { "@id": `${SITE_URL}/#organization` },
      offers,
    },
    {
      "@type": "FAQPage",
      mainEntity: FAQ.map(item => ({
        "@type": "Question",
        name: item.q,
        acceptedAnswer: { "@type": "Answer", text: item.a },
      })),
    },
  ];

  // "<" escapado para impedir o fechamento acidental da tag <script>.
  return `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@graph": graph }).replace(/</g, "\\u003c")}</script>`;
}

export function seoBodyHtml() {
  const starterPerCondo = formatBRL(pricePerCondominium("starter"));
  const plans = PLAN_CATALOG.map(plan => {
    const price = plan.priceCents ? `R$ ${formatBRL(plan.priceCents)}/mês` : "Sob consulta";
    return `<li><h3>${esc(plan.name)} — ${esc(price)}</h3><p>${esc(plan.description)}</p><ul>${plan.highlights
      .map(item => `<li>${esc(item)}</li>`)
      .join("")}</ul></li>`;
  }).join("");
  const faq = FAQ.map(item => `<dt>${esc(item.q)}</dt><dd>${esc(item.a)}</dd>`).join("");

  return `<main class="seo-prerender" style="max-width:880px;margin:0 auto;padding:48px 20px;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#0f172a;line-height:1.6">
  <p style="color:#2563eb;font-weight:600">Plataforma para síndicos profissionais</p>
  <h1 style="font-size:2.2rem;line-height:1.2">SindCopilot: todos os seus condomínios em uma única operação</h1>
  <p>Organize documentos, controle obrigações como AVCB, seguro e dedetização, consulte a convenção com IA, gere minutas de notificações e faça vistorias no celular com o Modo Visita, mesmo sem sinal.</p>
  <p><a href="/cadastro" style="display:inline-block;background:#2563eb;color:#fff;padding:12px 20px;border-radius:10px;text-decoration:none;font-weight:600">Testar 7 dias grátis</a> · sem cartão de crédito · a partir de R$ ${starterPerCondo} por condomínio/mês</p>
  <h2>Funcionalidades</h2>
  <ul>
    <li><strong>Dashboard multi-condomínio:</strong> pendências, documentos e prazos de toda a carteira em uma tela.</li>
    <li><strong>Agenda de compliance:</strong> AVCB, seguro predial, dedetização, caixa d'água, extintores e laudos com alerta antecipado.</li>
    <li><strong>Assistente de convenções e regimentos:</strong> respostas com documento, página e trecho utilizados.</li>
    <li><strong>OCR de notas fiscais e boletos:</strong> fornecedor, CNPJ, valor, data e categoria preenchidos pela IA.</li>
    <li><strong>Gerador de minutas:</strong> notificações, advertências e comunicados para revisão do síndico.</li>
    <li><strong>Modo Visita no celular:</strong> checklist, fotos, ditado por voz, funcionamento offline e relatório em PDF.</li>
    <li><strong>Fornecedores, ocorrências, financeiro e equipe:</strong> ajudantes com permissão por condomínio.</li>
  </ul>
  <h2 id="planos">Planos</h2>
  <ul>${plans}</ul>
  <p>Pagamento por Pix recorrente. Sem fidelidade: cancele pelo painel quando quiser.</p>
  <h2>Perguntas frequentes</h2>
  <dl>${faq}</dl>
  <p>Contato: <a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a> · <a href="/termos">Termos</a> · <a href="/privacidade">Privacidade</a> · <a href="/afiliados">Programa de afiliados</a></p>
</main>`;
}
