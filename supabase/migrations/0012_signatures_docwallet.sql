-- SindCopilot — assinatura via DocWallet (eletrônica DocWallet ou ICP-Brasil com certificado digital)
-- O síndico escolhe, por solicitação, quem cuida da assinatura:
--   sindcopilot → fluxo próprio (link + código por e-mail)
--   docwallet   → NexOffice/DocWallet (inclui ICP-Brasil via Lacuna). O arquivo vai para a DocWallet;
--                 aqui ficam só os ids externos e o status sincronizado.

alter table public.signature_requests
  add column if not exists provider text not null default 'sindcopilot',
  add column if not exists signature_mode text not null default 'electronic',
  add column if not exists external_document_id text,
  add column if not exists external_signature_id text,
  add column if not exists external_status text,
  add column if not exists external_synced_at timestamptz;

do $$ begin
  alter table public.signature_requests add constraint signature_requests_provider_chk check (provider in ('sindcopilot','docwallet'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.signature_requests add constraint signature_requests_mode_chk check (signature_mode in ('electronic','icp_brasil'));
exception when duplicate_object then null; end $$;

create unique index if not exists signature_requests_external_sig_idx
  on public.signature_requests(external_signature_id) where external_signature_id is not null;
