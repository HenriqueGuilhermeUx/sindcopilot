import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Ban, BadgeCheck, CheckCircle2, Clock, Copy, Download, Eye, FileSignature, Loader2, MessageCircle, Plus, RefreshCw, Send, Trash2, UserPlus, XCircle } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  ROLE_OPTIONS,
  SIGNER_STATUS_LABEL,
  STATUS_LABEL,
  cancelSignature,
  createSignature,
  listDocWalletModes,
  openNexOfficeHandoff,
  getSignature,
  listSignatures,
  regenerateManifest,
  remindSigner,
  whatsappLink,
  type DocWalletMode,
  type NewSigner,
  type SignatureDetail,
  type SignatureListItem,
  type SignatureStatus,
} from "@/lib/signatures";
import DocumentosAssinaturas from "@/components/DocumentosAssinaturas";

// Documentos que fazem sentido assinar (notas fiscais e boletos ficam de fora).
const SIGNABLE = new Set(["ata", "contrato", "ordem_servico", "laudo", "recibo", "regimento", "convencao", "outro"]);

const statusTone: Record<SignatureStatus, string> = {
  pending: "bg-amber-50 text-amber-800 border-amber-200",
  completed: "bg-emerald-50 text-emerald-800 border-emerald-200",
  declined: "bg-red-50 text-red-700 border-red-200",
  cancelled: "bg-slate-100 text-slate-600 border-slate-200",
  expired: "bg-slate-100 text-slate-600 border-slate-200",
};

const emptySigner = (): NewSigner => ({ name: "", email: "", phone: "", cpf: "", role: "outro" });
const fmt = (iso: string) => new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });

function ShareLink({ name, phone, link }: { name: string; phone: string | null; link: string }) {
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border p-2 text-sm">
      <span className="min-w-0 flex-1 truncate font-medium">{name}</span>
      <Button size="sm" variant="outline" onClick={async () => { await navigator.clipboard.writeText(link); toast.success("Link copiado."); }}><Copy className="mr-1 h-3.5 w-3.5" />Copiar</Button>
      <Button size="sm" variant="outline" asChild><a href={whatsappLink(phone, name, link)} target="_blank" rel="noreferrer"><MessageCircle className="mr-1 h-3.5 w-3.5" />WhatsApp</a></Button>
    </div>
  );
}

export default function Assinaturas() {
  const initialDocumentId = useMemo(() => Number(new URLSearchParams(window.location.search).get("documentId") || 0), []);
  const [items, setItems] = useState<SignatureListItem[] | null>(null);
  const [filterCondo, setFilterCondo] = useState("all");
  const [creating, setCreating] = useState(Boolean(initialDocumentId));
  const [detailId, setDetailId] = useState<number | null>(null);

  const { data: condos } = trpc.condominium.list.useQuery();
  const reload = () => listSignatures(filterCondo === "all" ? undefined : Number(filterCondo)).then(setItems).catch((e) => toast.error(e.message));
  useEffect(() => { void reload(); }, [filterCondo]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Assinaturas</h1>
          <p className="text-sm text-muted-foreground">Atas, contratos com fornecedores e advertências assinados eletronicamente, com trilha de auditoria e manifesto.</p>
        </div>
        <Button onClick={() => setCreating(true)}><Plus className="mr-2 h-4 w-4" />Nova assinatura</Button>
      </div>
      <DocumentosAssinaturas condominiumId={filterCondo === "all" ? undefined : Number(filterCondo)} />

      <Select value={filterCondo} onValueChange={setFilterCondo}>
        <SelectTrigger className="max-w-xs"><SelectValue placeholder="Todos os condomínios" /></SelectTrigger>
        <SelectContent>
          <SelectItem value="all">Todos os condomínios</SelectItem>
          {condos?.map((c: any) => <SelectItem key={c.id} value={String(c.id)}>{c.name}</SelectItem>)}
        </SelectContent>
      </Select>

      {!items ? (
        <div className="flex justify-center p-12 text-muted-foreground"><Loader2 className="h-6 w-6 animate-spin" /></div>
      ) : !items.length ? (
        <div className="py-16 text-center text-muted-foreground">
          <FileSignature className="mx-auto mb-3 h-12 w-12 opacity-30" />
          <p className="font-medium">Nenhuma assinatura ainda</p>
          <p className="mt-1 text-sm">Envie uma ata ou um contrato para assinatura em poucos cliques.</p>
        </div>
      ) : (
        <div className="grid gap-3">
          {items.map((item) => (
            <Card key={item.id} className="cursor-pointer border-0 shadow-sm transition hover:shadow-md" onClick={() => setDetailId(item.id)}>
              <CardContent className="flex items-center gap-4 p-4">
                <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-cyan-500/10 text-cyan-700"><FileSignature className="h-5 w-5" /></div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate text-sm font-medium">{item.title}</p>
                    <Badge variant="outline" className={statusTone[item.status]}>{STATUS_LABEL[item.status]}</Badge>
                    {item.sequential && <Badge variant="secondary">Em ordem</Badge>}
                    {item.provider === "docwallet" && <Badge variant="secondary">{item.signatureMode === "icp_brasil" ? "ICP-Brasil" : "DocWallet"}</Badge>}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-x-4 text-xs text-muted-foreground">
                    <span>{item.condominiumName}</span>
                    <span>{item.signed}/{item.total} assinaturas</span>
                    <span>{item.status === "completed" && item.completedAt ? `Concluído em ${fmt(item.completedAt)}` : `Prazo ${new Date(item.expiresAt).toLocaleDateString("pt-BR")}`}</span>
                  </div>
                </div>
                <div className="hidden h-2 w-24 overflow-hidden rounded-full bg-muted sm:block"><div className="h-full bg-emerald-500" style={{ width: `${item.total ? (item.signed / item.total) * 100 : 0}%` }} /></div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <NewSignatureDialog
        open={creating}
        initialDocumentId={initialDocumentId}
        onClose={() => setCreating(false)}
        onCreated={(id) => { void reload(); setDetailId(id); }}
      />
      <SignatureDetailDialog id={detailId} onClose={() => setDetailId(null)} onChanged={() => void reload()} />
    </div>
  );
}

function NewSignatureDialog({ open, initialDocumentId, onClose, onCreated }: { open: boolean; initialDocumentId: number; onClose: () => void; onCreated: (id: number) => void }) {
  const { data: condos } = trpc.condominium.list.useQuery();
  const { data: allDocs } = trpc.document.listAll.useQuery(undefined, { enabled: open });
  const { data: profile } = trpc.profile.get.useQuery(undefined, { enabled: open });
  const [condoId, setCondoId] = useState("");
  const [documentId, setDocumentId] = useState("");
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [days, setDays] = useState("15");
  const [sequential, setSequential] = useState(false);
  const [signers, setSigners] = useState<NewSigner[]>([emptySigner()]);
  const [busy, setBusy] = useState(false);
  const [links, setLinks] = useState<Array<{ name: string; phone: string | null; link: string | null }> | null>(null);
  const [createdId, setCreatedId] = useState<number | null>(null);
  // "simple" = fluxo próprio; "docwallet" e "icp" = pela DocWallet.
  const [kind, setKind] = useState<"simple" | "docwallet" | "icp">("simple");
  const [icpConfirmed, setIcpConfirmed] = useState(false);
  const [dwModes, setDwModes] = useState<DocWalletMode[] | null>(null);
  const [dwError, setDwError] = useState<{ message: string; needsConnection: boolean } | null>(null);
  const [created, setCreated] = useState<"simple" | "docwallet" | "icp">("simple");

  useEffect(() => {
    if (!open || dwModes || dwError) return;
    listDocWalletModes().then((r) => setDwModes(r.modes)).catch((e: any) => setDwError({ message: e.message, needsConnection: e.needsConnection === true }));
  }, [open, dwModes, dwError]);
  const dwAvailable = (id: string) => Boolean(dwModes?.find((m) => m.id === id && m.available));

  useEffect(() => {
    if (!open || !initialDocumentId || !allDocs) return;
    const doc: any = allDocs.find((d: any) => d.id === initialDocumentId);
    if (doc) { setCondoId(String(doc.condominiumId)); setDocumentId(String(doc.id)); setTitle(doc.title || ""); }
  }, [open, initialDocumentId, allDocs]);

  const docs = (allDocs || []).filter((d: any) => SIGNABLE.has(d.type) && (!condoId || String(d.condominiumId) === condoId));

  const reset = () => { setDocumentId(""); setTitle(""); setMessage(""); setSigners([emptySigner()]); setSequential(false); setLinks(null); setCreatedId(null); setKind("simple"); setIcpConfirmed(false); };
  const close = () => { if (createdId) onCreated(createdId); reset(); onClose(); };

  const update = (index: number, patch: Partial<NewSigner>) => setSigners((list) => list.map((s, i) => (i === index ? { ...s, ...patch } : s)));
  const addMe = () => {
    const p: any = profile || {};
    if (!p.email) return toast.error("Complete seu perfil com e-mail para se incluir.");
    setSigners((list) => [...list.filter((s) => s.name || s.email), { name: p.name || "", email: p.email, phone: p.phone || "", cpf: p.cpf || "", role: "sindico" }]);
  };

  async function submit() {
    if (!documentId) return toast.error("Escolha o documento.");
    const clean = signers.filter((s) => s.name.trim() || s.email.trim());
    if (!clean.length) return toast.error("Inclua pelo menos um signatário.");
    if (kind === "icp" && !icpConfirmed) return toast.error("Confirme que cada signatário tem certificado digital ICP-Brasil.");
    setBusy(true);
    try {
      const result = await createSignature({
        documentId: Number(documentId),
        title: title || undefined,
        message: message || undefined,
        expiresInDays: Number(days) || 15,
        sequential: kind === "simple" ? sequential : false,
        signers: clean.map((s) => ({ ...s, phone: s.phone || undefined, cpf: s.cpf || undefined })),
        provider: kind === "simple" ? "sindcopilot" : "docwallet",
        mode: kind === "icp" ? "icp_brasil" : "electronic",
        humanConfirmed: kind === "icp" ? icpConfirmed : false,
      });
      setCreatedId(result.id);
      setLinks(result.links);
      setCreated(kind);
      toast.success(kind === "simple" ? "Solicitação criada. Os convites foram enviados por e-mail." : "Solicitação criada na DocWallet.");
    } catch (error: any) {
      if (error?.needsConnection) setDwError({ message: error.message, needsConnection: true });
      toast.error((error as Error).message);
    } finally { setBusy(false); }
  }

  return (
    <Dialog open={open} onOpenChange={(value) => { if (!value) close(); }}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader><DialogTitle>{links ? "Convites enviados" : "Enviar documento para assinatura"}</DialogTitle></DialogHeader>
        {links ? (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">{created === "simple"
              ? "Cada pessoa recebeu o link por e-mail. Se quiser, mande também pelo WhatsApp:"
              : created === "icp"
                ? "Envie o link de cada pessoa. Ela vai assinar com o certificado digital dela (e-CPF/e-CNPJ A1 ou A3) pela DocWallet."
                : "Envie o link de cada pessoa. A assinatura e as evidências ficam na DocWallet."}</p>
            {links.map((l) => l.link
              ? <ShareLink key={l.name} name={l.name} phone={l.phone} link={l.link} />
              : <div key={l.name} className="rounded-lg border p-2 text-sm text-muted-foreground">{l.name} — {created === "simple" ? "recebe o link quando chegar a vez dele(a)." : "o link aparece na solicitação assim que a DocWallet liberar."}</div>)}
            <p className="text-xs text-muted-foreground">Os links são pessoais. Para reenviar, use “Lembrar” na solicitação.</p>
            <Button className="w-full" onClick={close}>Concluir</Button>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5"><Label>Condomínio</Label>
                <Select value={condoId} onValueChange={(v) => { setCondoId(v); setDocumentId(""); }}>
                  <SelectTrigger><SelectValue placeholder="Selecione..." /></SelectTrigger>
                  <SelectContent>{condos?.map((c: any) => <SelectItem key={c.id} value={String(c.id)}>{c.name}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5"><Label>Documento</Label>
                <Select value={documentId} onValueChange={(v) => { setDocumentId(v); const d: any = docs.find((x: any) => String(x.id) === v); if (d && !title) setTitle(d.title || ""); }}>
                  <SelectTrigger><SelectValue placeholder={condoId ? (docs.length ? "Selecione..." : "Nenhum documento") : "Escolha o condomínio"} /></SelectTrigger>
                  <SelectContent>{docs.map((d: any) => <SelectItem key={d.id} value={String(d.id)}>{d.title}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            </div>
            <p className="-mt-2 text-xs text-muted-foreground">Envie o arquivo antes em Documentos (de preferência em PDF). O arquivo enviado é o que vale: guardamos o código de integridade dele.</p>
            <div className="space-y-1.5">
              <Label>Tipo de assinatura</Label>
              <div className="grid gap-2 sm:grid-cols-3">
                {([
                  ["simple", "Eletrônica simples", "Link + código por e-mail. Atas, advertências, termos do dia a dia.", true],
                  ["docwallet", "DocWallet", "Assinatura eletrônica com a trilha de evidências da DocWallet.", dwAvailable("electronic")],
                  ["icp", "ICP-Brasil", "Certificado digital (e-CPF/e-CNPJ). Contratos com fornecedor, procurações, documentos que exigem validade plena.", dwAvailable("icp_brasil")],
                ] as const).map(([value, label, hint, available]) => (
                  <button key={value} type="button" disabled={!available}
                    onClick={() => setKind(value)}
                    className={`rounded-xl border p-3 text-left text-sm transition ${kind === value ? "border-cyan-600 bg-cyan-50" : "hover:bg-muted/50"} ${available ? "" : "cursor-not-allowed opacity-50"}`}>
                    <span className="flex items-center gap-1.5 font-medium">{value === "icp" && <BadgeCheck className="h-4 w-4 text-cyan-700" />}{label}</span>
                    <span className="mt-1 block text-xs text-muted-foreground">{hint}</span>
                  </button>
                ))}
              </div>
              {dwError && (
                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900">
                  <span className="flex-1">DocWallet / ICP-Brasil: {dwError.message}</span>
                  {dwError.needsConnection && <Button size="sm" variant="outline" onClick={() => openNexOfficeHandoff().catch((e) => toast.error(e.message))}>Conectar DocWallet</Button>}
                </div>
              )}
              {kind === "icp" && (
                <label className="flex items-start gap-2 rounded-lg border p-2 text-xs">
                  <Switch checked={icpConfirmed} onCheckedChange={setIcpConfirmed} />
                  <span>Confirmo que cada signatário tem certificado digital ICP-Brasil válido. O certificado e a senha ficam com quem assina: nunca passam pelo SindCopilot. Conta 1 uso da franquia DocWallet.</span>
                </label>
              )}
              {kind !== "simple" && <p className="text-xs text-muted-foreground">Pela DocWallet o arquivo precisa ser PDF, JPG ou PNG, e as pessoas assinam em qualquer ordem.</p>}
            </div>
            <div className="space-y-1.5"><Label>Título</Label><Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Ex.: Ata da AGO de março" /></div>
            <div className="space-y-1.5"><Label>Mensagem (opcional)</Label><Textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={2} placeholder="Vai junto no e-mail de convite" /></div>
            <div className="flex flex-wrap items-center gap-6">
              <div className="flex items-center gap-2"><Label>Prazo</Label><Input className="w-20" type="number" min={1} max={90} value={days} onChange={(e) => setDays(e.target.value)} /><span className="text-sm text-muted-foreground">dias</span></div>
              {kind === "simple" && <label className="flex items-center gap-2 text-sm"><Switch checked={sequential} onCheckedChange={setSequential} />Assinar na ordem da lista</label>}
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between"><Label>Quem assina</Label>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={addMe}><UserPlus className="mr-1 h-3.5 w-3.5" />Incluir eu</Button>
                  <Button size="sm" variant="outline" onClick={() => setSigners((l) => [...l, emptySigner()])} disabled={signers.length >= 20}><Plus className="mr-1 h-3.5 w-3.5" />Pessoa</Button>
                </div>
              </div>
              {signers.map((s, i) => (
                <div key={i} className="grid gap-2 rounded-xl border p-3 sm:grid-cols-6">
                  <Input className="sm:col-span-2" placeholder="Nome completo" value={s.name} onChange={(e) => update(i, { name: e.target.value })} />
                  <Input className="sm:col-span-2" type="email" placeholder="E-mail" value={s.email} onChange={(e) => update(i, { email: e.target.value })} />
                  <Select value={s.role} onValueChange={(v) => update(i, { role: v as NewSigner["role"] })}>
                    <SelectTrigger className="sm:col-span-2"><SelectValue /></SelectTrigger>
                    <SelectContent>{ROLE_OPTIONS.map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent>
                  </Select>
                  <Input className="sm:col-span-2" placeholder="WhatsApp (opcional)" value={s.phone} onChange={(e) => update(i, { phone: e.target.value })} />
                  <Input className="sm:col-span-2" placeholder="CPF (opcional)" value={s.cpf} onChange={(e) => update(i, { cpf: e.target.value })} />
                  <div className="flex items-center justify-end gap-2 sm:col-span-2">
                    {sequential && <span className="text-xs text-muted-foreground">{i + 1}º a assinar</span>}
                    <Button size="icon" variant="ghost" className="h-8 w-8 text-destructive" onClick={() => setSigners((l) => l.filter((_, j) => j !== i))} disabled={signers.length === 1}><Trash2 className="h-3.5 w-3.5" /></Button>
                  </div>
                </div>
              ))}
              <p className="text-xs text-muted-foreground">{kind === "simple"
                ? "Ninguém precisa criar conta: cada pessoa recebe um link e confirma a identidade com um código enviado ao e-mail. Se informar o CPF, ele precisa conferir na hora de assinar."
                : kind === "icp"
                  ? "Cada pessoa recebe um link da DocWallet e assina com o próprio certificado digital."
                  : "Cada pessoa recebe um link da DocWallet para assinar."}</p>
            </div>
            <Button className="w-full" onClick={() => void submit()} disabled={busy}>{busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}Enviar para assinatura</Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

const EVENT_LABEL: Record<string, string> = {
  created: "Solicitação criada", sent: "Convite enviado", reminded: "Lembrete enviado", viewed: "Abriu o documento",
  otp_sent: "Pediu código", otp_failed: "Errou o código", signed: "Assinou", declined: "Recusou",
  completed: "Concluída", cancelled: "Cancelada",
};

function SignatureDetailDialog({ id, onClose, onChanged }: { id: number | null; onClose: () => void; onChanged: () => void }) {
  const [detail, setDetail] = useState<SignatureDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [shared, setShared] = useState<{ name: string; phone: string | null; link: string } | null>(null);

  const load = (target: number) => getSignature(target).then(setDetail).catch((e) => toast.error(e.message));
  useEffect(() => { setDetail(null); setShared(null); if (id) void load(id); }, [id]);

  async function act(fn: () => Promise<unknown>, success: string) {
    setBusy(true);
    try { await fn(); toast.success(success); if (id) await load(id); onChanged(); }
    catch (error) { toast.error((error as Error).message); }
    finally { setBusy(false); }
  }

  return (
    <Dialog open={id != null} onOpenChange={(value) => { if (!value) onClose(); }}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader><DialogTitle>{detail?.title || "Assinatura"}</DialogTitle></DialogHeader>
        {!detail ? <div className="flex justify-center p-8"><Loader2 className="h-5 w-5 animate-spin" /></div> : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Badge variant="outline" className={statusTone[detail.status]}>{STATUS_LABEL[detail.status]}</Badge>
              <span className="text-muted-foreground">{detail.condominiumName}</span>
              {detail.sequential && <Badge variant="secondary">Em ordem</Badge>}
              {detail.provider === "docwallet" && <Badge variant="secondary">{detail.signatureMode === "icp_brasil" ? "ICP-Brasil · DocWallet" : "DocWallet"}</Badge>}
            </div>
            {detail.provider === "docwallet" && (
              <p className="text-xs text-muted-foreground">
                {detail.syncError ? `Não conseguimos atualizar com a DocWallet agora: ${detail.syncError}` : "Status atualizado com a DocWallet ao abrir esta tela."}
                {" "}O documento assinado{detail.signatureMode === "icp_brasil" ? " (PAdES, ICP-Brasil)" : ""} e as evidências ficam na DocWallet.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {detail.documentUrl && <Button size="sm" variant="outline" asChild><a href={detail.documentUrl} target="_blank" rel="noreferrer"><Eye className="mr-1 h-3.5 w-3.5" />Documento</a></Button>}
              {detail.manifestUrl && <Button size="sm" asChild><a href={detail.manifestUrl} target="_blank" rel="noreferrer"><Download className="mr-1 h-3.5 w-3.5" />Manifesto de assinaturas</a></Button>}
              {detail.status === "completed" && detail.manifestStatus !== "ready" && detail.provider !== "docwallet" && <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(() => regenerateManifest(detail.id), "Manifesto gerado.")}><RefreshCw className="mr-1 h-3.5 w-3.5" />Gerar manifesto</Button>}
              {detail.status === "pending" && <Button size="sm" variant="outline" className="text-destructive" disabled={busy} onClick={() => { if (confirm("Cancelar esta solicitação? Os links deixam de funcionar.")) void act(() => cancelSignature(detail.id), "Solicitação cancelada."); }}><Ban className="mr-1 h-3.5 w-3.5" />Cancelar</Button>}
            </div>
            <p className="break-all text-xs text-muted-foreground">SHA-256 do arquivo: {detail.documentSha256}</p>

            {shared && <ShareLink name={shared.name} phone={shared.phone} link={shared.link} />}

            <div className="space-y-2">
              {detail.signers.map((s) => (
                <div key={s.id} className="flex flex-wrap items-center gap-3 rounded-xl border p-3">
                  {s.status === "signed" ? <CheckCircle2 className="h-5 w-5 text-emerald-600" /> : s.status === "declined" ? <XCircle className="h-5 w-5 text-destructive" /> : <Clock className="h-5 w-5 text-amber-600" />}
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{detail.sequential ? `${s.signOrder}º · ` : ""}{s.name} <span className="font-normal text-muted-foreground">· {s.roleLabel}</span></p>
                    <p className="text-xs text-muted-foreground">{s.email} · {SIGNER_STATUS_LABEL[s.status]}{s.signedAt ? ` em ${fmt(s.signedAt)}` : ""}{s.declineReason ? ` — “${s.declineReason}”` : ""}</p>
                  </div>
                  {detail.status === "pending" && (s.status === "pending" || s.status === "viewed") && (
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(async () => { const r = await remindSigner(detail.id, s.id); setShared({ name: s.name, phone: r.phone, link: r.link }); }, detail.provider === "docwallet" ? "Link DocWallet pronto para reenviar." : "Novo link enviado por e-mail.")}>
                      <Send className="mr-1 h-3.5 w-3.5" />Lembrar
                    </Button>
                  )}
                </div>
              ))}
            </div>

            <div>
              <p className="mb-2 text-xs font-medium text-muted-foreground">Trilha de auditoria</p>
              <div className="space-y-1 text-xs">
                {detail.events.map((e) => <div key={e.id} className="flex gap-2"><span className="w-32 shrink-0 text-muted-foreground">{fmt(e.at)}</span><span>{EVENT_LABEL[e.type] || e.type}{e.who ? ` · ${e.who}` : ""}</span></div>)}
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
