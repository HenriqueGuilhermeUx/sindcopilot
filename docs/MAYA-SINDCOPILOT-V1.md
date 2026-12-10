# Maya no SindCopilot — v1 (Ecossistema Alternative Ventures, Fase 1)

> Status: PR em draft, sem merge. Nível de autoridade 1 — prepara tudo para
> 1 toque de aprovação. O Assistente 360 continua existindo: a Maya é a
> superfície conversacional por cima dele, com o mesmo contexto operacional,
> o mesmo histórico e o mesmo limite de IA do plano. Nada foi arrancado.

## O que foi criado (repo sindcopilot)

| Arquivo | Papel |
|---|---|
| `src/server/staff-maya.ts` | Router `/api/staff`: `GET /session` (validação de sessão p/ o gateway Staff, sem efeito colateral), `GET /context` (contexto operacional só-leitura), `POST /assistant` (proxy autenticado p/ a função Staff `sindcopilot-assistant.mts`). Sem service key → `503 staff_maya_not_configured`. Viewer → 403. Consome a mesma cota `ai` do plano e persiste na mesma conversa do Assistente 360. |
| `src/server/staff-maya-context.ts` | Helpers puros: monta o payload de contexto (teto de 6000 chars no texto operacional), valida `condominiumId`, detecta o 503 de "Maya não configurada". |
| `src/server/staff-maya.test.ts` | Testes vitest: payload, validação, fiação do router/env. |
| `src/server/assistant-api.ts` | `buildOperationalContext` passou a ser exportada (reuso pela Maya, sem mudar comportamento). |
| `src/server/core/env.ts` + `.env.example` | `STAFF_SINDCOPILOT_ASSISTANT_URL` (opcional) e `STAFF_SINDCOPILOT_SERVICE_KEY` (opcional, mín. 24). Só nomes no `.env.example` — nenhum segredo. |
| `src/server/index.ts` | Monta `/api/staff` com o mesmo rate limit do assistente (30/min). |
| `src/pages/Assistente.tsx` | Página vira "Maya — Assistente IA": toggle de motor Maya / Assistente local (padrão Maya), fallback automático p/ o local quando a Maya responde 503, selo "Maya" nas respostas dela, 2 sugestões novas ("Me resume o dia", rascunho de comunicado) e o aviso de guardrail no subtítulo. |
| `src/pages/Home.tsx` | Card compacto "Maya — sua assistente" no dashboard (`/dashboard`), com botão p/ `/assistente`. |
| `src/components/DashboardLayout.tsx` | Item do menu "Assistente IA" → "Maya". |

## O que a Maya faz no SindCopilot

- Resumir o operacional: carteira, obrigações abertas/atrasadas, ocorrências (incl. urgentes), documentos, comunicados, despesas pendentes de aprovação.
- Ensinar as features e guiar fluxos (ex.: como assinar — fluxo próprio; a DocWallet está DESLIGADA até o NexOffice estar no ar, e a Maya diz isso).
- Preparar rascunhos (comunicados, follow-ups) para 1 toque de aprovação.
- Organizar o dia: prioridades por prazo, o que precisa de atenção agora.

## Guardrails (em código, nos dois repos)

- Nunca parecer jurídico, nunca prometer resultado legal, nunca afirmar regra/artigo/cláusula/página/prazo/penalidade sem fonte interna.
- Nunca enviar comunicado/mensagem a moradores — só rascunhar.
- Nada de execução externa: sem envio, agendamento, assinatura ou publicação.
- Uma Maya por produto, sem memória compartilhada; o contexto é só o operacional do SindCopilot.

## O que falta para ligar (fora do código — Henrique / deploy)

1. Criar `STAFF_SINDCOPILOT_SERVICE_KEY` no Netlify do smart-bot-staff (`app.smartbots.club`) — valor gerado na hora, nunca em chat/PR.
2. Criar a MESMA chave no Render do SindCopilot (`STAFF_SINDCOPILOT_SERVICE_KEY`) + `STAFF_SINDCOPILOT_ASSISTANT_URL` e redeployar. Sem isso a página continua funcionando com o Assistente local (fallback automático).
3. Revisar e mergear as duas PRs draft (esta + a do repo `smart-bot-staff`).
4. Teste e2e com sessão real: `/assistente` → "Me resume o dia" → resposta com dados da carteira; confirmar o selo "Maya"; confirmar que `GET /api/staff/session` valida a sessão p/ o gateway.

## Dependências que NÃO destravam esta entrega

- **NexOffice no ar:** só destrava a DocWallet. A Maya já guia o fluxo próprio e avisa que a DocWallet está desligada. Quando ligar: trocar o `docWalletEnabled: false` fixo em `staff-maya.ts` pelo estado real de `docwalletModes` (`services/signature-docwallet`) e atualizar o conhecimento da função Staff.
- **Kapso Pro:** só destrava envio real de WhatsApp (ainda trava no Free esgotado; Pro só no primeiro lead). Não bloqueia a Maya.
- **Modo:** ainda não integrado ao SindCopilot; a Maya não promete peças nem créditos.
