# DocWallet escondido no SindCopilot (frente D + rodada 2 reconciliacao, 11/12/2026)

Decisao do Henrique: quem paga o produto usa documentos/assinaturas por dentro,
sem marca DocWallet gritante, **com limites por plano do produto de origem**.

## Estado

- PR draft aditiva e **desligada por padrao** (`DOCWALLET_HIDDEN_ENABLED` !=
  `true` = rotas 503, UI invisivel, nenhuma chamada de rede).
- Rodada 2: cliente reconciliado ao **contrato real** da PR
  `docwallet-backend#41` (branch `draft/docwallet-tinindo-backend-p0p1`,
  `dw_service_api.py`), que segue em draft e com
  `DOCWALLET_SERVICE_API_ENABLED=false` (rotas 404 la). Nada esta live.
- UI montada na pagina Assinaturas (1 linha + import); rota server
  `/api/docwallet-hidden/*` registrada (flag off = 503). Caminho NexOffice
  existente intocado e desligado — ligar um caminho so, nunca os dois para o
  mesmo condominio.

## Contrato REAL (backend #41)

```
Auth: Authorization: Bearer dwsk_<prefix>.<segredo>  (produto vem da conta
      da chave; NAO existe header X-DocWallet-Product)
      Escopos: documents:write/read, signatures:write/read, usage:write/read
POST /api/service/v1/documents   {title, content_text|pdf_base64, filename?,
                                  external_ref?}
  -> 201 {success, document:{id,title,filename,sha256,sizeBytes,externalRef}}
     (so guarda; NAO cria assinatura)
GET  /api/service/v1/documents/:id
POST /api/service/v1/signatures  {title, content|pdf_base64, filename?,
                                  parties[{name,email,phone?}],
                                  signature_mode: electronic|icp}
  (alias: POST /api/service/v1/contracts, mesmo handler)
  -> 201 {success, signature:{id,title,status,mode,source:{kind:
     uploaded_pdf|text_fallback}, parties[{id,name,email,url:/sign/<codigo>}]}}
GET  /api/service/v1/signatures/:id -> status, hashes, source, parties
GET  /api/service/v1/usage -> {product,originPlan,period,
     usage:{documents,signatures,icp,whatsapp}, quotas:{...}}
     (mes corrente, AGREGADO da conta do produto; sem workspace/periodo)
POST /api/service/v1/usage/events {kind, n}
Erros: {success:false,error} — 400 validacao, 401 chave invalida/expirada,
  403 escopo/conta inativa, 404 flag backend off ou recurso de outra conta,
  409 Idempotency-Key reusada com outro payload, 413 >25 MB,
  402 {code:"service_quota", limit:{kind,limit,used}}, 503 assinatura fora.
Idempotency-Key: max 180 chars, unica por conta; replay mesmo payload
  devolve a resposta gravada (201). Cliente usa
  sindcopilot:condo-<id>:<doc|sig>:<externalRef> (backend nao separa a chave por tipo) (hash se passar de 180).
Webhook: SO signature.completed, via cron `flask service-webhooks` no
  backend, header X-DocWallet-Signature: t=<unix>,v1=<HMAC-SHA256 "t.rawBody">
  + X-DocWallet-Event-Id; payload {eventId,type,product,signature:{id,title,
  status,finalHash,completedAt}}; retry/backoff, dedupe pelo eventId.
```

Divergencias do contrato proposto (frente D) corrigidas no cliente:
documento+assinatura numa chamada so (agora 2), `file_base64`->`pdf_base64`,
`content_text` na assinatura -> `content`, header de produto removido,
`kind/workspace_ref/user_ref/plan_code` nao sao enviados (backend ignora;
workspace vai na idempotency-key e no external_ref do documento),
402 `quota_exceeded` -> `service_quota` com `limit`, usage sem query,
webhook sem declined/expired/document.created.

## Quotas — atencao

Backend impoe teto **agregado da conta sindcopilot** por mes (origin_plan da
conta: free/pro/team/plus/business/partner ou override `quotas`), nao por
condominio nem pelo plano do cliente final. Os limites abaixo sao a franquia
prometida por condominio/plano; **antes de producao** e preciso medicao local
persistida por condominio (tabela propria, nao criada nesta PR) para um
condominio nao consumir a franquia dos outros, e dimensionar o teto agregado
da conta. Assinatura eletronica conta `signatures`, ICP conta so `icp`,
documento conta `documents`.

| Plano | Preco/mes | Docs/mes | Assin. eletronicas | Assin. ICP | Custo Lacuna max (R$ 0,50/ICP) |
|---|---|---|---|---|---|
| starter | R$ 97 | 200 | 10 | 3 | R$ 1.50 (1.5%) |
| pro | R$ 247 | 1000 | 40 | 12 | R$ 6.00 (2.4%) |
| scale | sob consulta | 5000 | 150 | 40 | R$ 20.00 |

Free/trial nao tem franquia (rota responde 403 plan_not_included). Plano e
condominio vem da sessao/entitlement no servidor, nunca do corpo. ICP exige
confirmacao explicita na UI e `icpConfirmed=true` na rota.

## Pendencias antes de ligar

1. Backend #41 merge/deploy + `DOCWALLET_SERVICE_API_ENABLED=true` +
   `DOCWALLET_SERVICE_WEBHOOK_MASTER_KEY` + conta/chave sindcopilot com
   escopos e quotas agregadas (webhook_url https).
2. Medicao local por condominio + tabela de mapeamento externalRef/signatureId
   (backend nao guarda workspace; assinatura nem external_ref).
3. Webhook receiver: montar rota raw antes do `express.json` global (HMAC
   exige rawBody exato); helpers `verify/parseDocWalletWebhook` prontos.
4. Decidir caminho direto x NexOffice; staging com 1 condominio piloto:
   texto eletronico, PDF ICP real, webhook, estouro de quota, replay
   idempotente.

## Envs (so nomes)

Server: `DOCWALLET_HIDDEN_ENABLED=false`, `DOCWALLET_BASE_URL`,
`DOCWALLET_API_KEY`, `DOCWALLET_WEBHOOK_SECRET`. UI: `VITE_DOCWALLET_HIDDEN_ENABLED=false`.

## Rodada 3 (11/12/2026) — contrato novo do backend #41 (frente A em paralelo)

- `POST /api/service/v1/documents` e `/signatures` agora enviam
  `workspace_ref` (prefixado pelo produto, derivado SO da sessao no
  servidor — id interno, sem PII) e `workspace_limits`
  `{documents, electronic_signatures, icp_signatures}` derivados da tabela
  do plano de origem resolvido no servidor. Browser nunca manda
  workspace/limites (campos do corpo sao ignorados/nao lidos).
- `402 service_quota` novo `{scope:"workspace"|"account", metric, limit,
  used, workspace_ref, period}`: cliente expoe `quota` e mensagem clara
  (workspace = franquia do plano acabou, upgrade/proximo mes; account =
  limite geral do servico, suporte/proximo periodo). Formato legado
  `limit{kind}` continua aceito na leitura.
- `GET /api/service/v1/usage?workspace_ref=&period=YYYY-MM` (sem
  workspace = agregado da conta).
- `signature_mode:"icp"` exige `pdf_base64`: recusado localmente (UI +
  servidor + nucleo) sem rede; texto so na eletronica.
- Webhook: so `signature.completed`, HMAC `t.rawBody`
  (`X-DocWallet-Signature`), `X-DocWallet-Event-Id` conferido com o
  payload, dedupe persistente por eventId (insert unique; replay = 200
  sem reprocessar; store indisponivel = 503 p/ retry, nunca 200 sem
  dedupe). Tabela SQL incluida na PR, NAO aplicada.
- Flags seguem DESLIGADAS; nada mergeado/publicado nesta rodada. Ordem de
  merge: #41 -> rebase #40 -> #31 -> #32 -> escondidos. Flags/chaves/SQL
  so pos merge+deploy+staging (1 workspace piloto, teste real completo).

- SindCopilot: workspace = condominio validado da sessao
  (`sindcopilot:condo-<id>`), plano do entitlement do dono
  (starter/pro/scale; free/trial sem franquia). Receiver webhook montado
  com `express.raw` ANTES do `express.json` global em
  `POST /api/docwallet-hidden/webhook` (rawBody exato p/ HMAC), dedupe em
  `docwallet_webhook_events` via supabaseAdmin (SQL nao aplicado).
  Decidir direto x NexOffice antes de ligar (um caminho so).
