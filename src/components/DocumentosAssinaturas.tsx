/**
 * "Documentos e assinaturas" dentro do SindCopilot (frente D) — UI minima,
 * sem marca DocWallet. Desligada por padrao: sem
 * VITE_DOCWALLET_HIDDEN_ENABLED=true nao renderiza nada. Para exibir, montar
 * na pagina Assinaturas/Documentos apos o review (1 linha; nao feito nesta
 * PR para nao tocar paginas existentes).
 */
const LIMITS: Record<string, [number, number, number]> = {
  starter: [200, 10, 3], pro: [1000, 40, 12], scale: [5000, 150, 40],
};

export default function DocumentosAssinaturas({ planCode = "starter" }: { planCode?: string }) {
  if (import.meta.env.VITE_DOCWALLET_HIDDEN_ENABLED !== "true") return null;
  const [docs, electronic, icp] = LIMITS[planCode] ?? LIMITS.starter;
  return (
    <section>
      <h2>Documentos e assinaturas</h2>
      <p>Atas, contratos de prestadores e certidoes do condominio, com assinatura
        eletronica ou ICP-Brasil.</p>
      <p>Franquia mensal do plano: {docs} documentos, {electronic} assinaturas
        eletronicas, {icp} ICP-Brasil.</p>
      {/* TODO: listagem/criacao via API do servidor (frente A entregar o contrato) */}
    </section>
  );
}
