import { useEffect, useRef, useState } from "react";
import { useParams } from "wouter";
import { toast } from "sonner";
import { CheckCircle2, Download, Eraser, FileText, Loader2, Mail, PenLine, ShieldCheck, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  declineSignature,
  getPublicSignature,
  requestSignatureCode,
  submitSignature,
  type PublicSignature,
} from "@/lib/signatures";

function SignaturePad({ onChange }: { onChange: (dataUrl: string | null) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const strokes = useRef(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = canvas.offsetWidth * ratio;
    canvas.height = canvas.offsetHeight * ratio;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.scale(ratio, ratio);
    ctx.lineWidth = 2.2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#0f172a";
  }, []);

  const point = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };

  const start = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const ctx = event.currentTarget.getContext("2d");
    if (!ctx) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drawing.current = true;
    const { x, y } = point(event);
    ctx.beginPath();
    ctx.moveTo(x, y);
  };

  const move = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current) return;
    const ctx = event.currentTarget.getContext("2d");
    if (!ctx) return;
    const { x, y } = point(event);
    ctx.lineTo(x, y);
    ctx.stroke();
  };

  const end = () => {
    if (!drawing.current) return;
    drawing.current = false;
    strokes.current += 1;
    onChange(canvasRef.current?.toDataURL("image/png") || null);
  };

  const clear = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    strokes.current = 0;
    onChange(null);
  };

  return (
    <div className="space-y-2">
      <canvas
        ref={canvasRef}
        className="h-40 w-full touch-none rounded-xl border-2 border-dashed border-slate-300 bg-white"
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={end}
        onPointerLeave={end}
        aria-label="Área para desenhar a assinatura"
      />
      <div className="flex justify-between text-xs text-muted-foreground">
        <span>Desenhe com o dedo ou o mouse</span>
        <button type="button" onClick={clear} className="flex items-center gap-1 hover:text-foreground"><Eraser className="h-3 w-3" />Limpar</button>
      </div>
    </div>
  );
}

const fmtDate = (iso: string) => new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });

export default function Assinar() {
  const params = useParams<{ token: string }>();
  const token = params.token || "";
  const [data, setData] = useState<PublicSignature | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [typedName, setTypedName] = useState("");
  const [cpf, setCpf] = useState("");
  const [otp, setOtp] = useState("");
  const [codeSentTo, setCodeSentTo] = useState<string | null>(null);
  const [signature, setSignature] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [declining, setDeclining] = useState(false);
  const [declineReason, setDeclineReason] = useState("");
  const [done, setDone] = useState<"signed" | "declined" | null>(null);

  const load = () => getPublicSignature(token).then(setData).catch((error) => setLoadError(error.message));
  useEffect(() => { void load(); }, [token]);

  async function sendCode() {
    setBusy(true);
    try {
      const result = await requestSignatureCode(token);
      setCodeSentTo(result.sentTo);
      toast.success(`Código enviado para ${result.sentTo}`);
    } catch (error) {
      toast.error((error as Error).message);
    } finally { setBusy(false); }
  }

  async function sign() {
    if (!signature) return toast.error("Desenhe a sua assinatura.");
    if (!consent) return toast.error("Aceite o termo para assinar.");
    setBusy(true);
    try {
      await submitSignature(token, { typedName, cpf: cpf || undefined, otp, signatureImage: signature, consent: true });
      setDone("signed");
      await load();
    } catch (error) {
      toast.error((error as Error).message);
    } finally { setBusy(false); }
  }

  async function decline() {
    setBusy(true);
    try {
      await declineSignature(token, declineReason);
      setDone("declined");
      await load();
    } catch (error) {
      toast.error((error as Error).message);
    } finally { setBusy(false); }
  }

  if (loadError) {
    return <Shell><Card><CardContent className="p-8 text-center"><XCircle className="mx-auto mb-3 h-10 w-10 text-destructive" /><p className="font-semibold">{loadError}</p><p className="mt-2 text-sm text-muted-foreground">Se precisar, peça um novo link ao síndico.</p></CardContent></Card></Shell>;
  }
  if (!data) return <Shell><div className="flex justify-center p-16 text-muted-foreground"><Loader2 className="h-6 w-6 animate-spin" /></div></Shell>;

  const alreadySigned = data.signer.status === "signed" || done === "signed";
  const declined = data.signer.status === "declined" || done === "declined";
  const open = data.status === "pending" && !alreadySigned && !declined;

  return (
    <Shell>
      <Card>
        <CardHeader className="pb-3">
          <p className="text-xs uppercase tracking-wide text-muted-foreground">{data.condominiumName} · enviado por {data.managerName}</p>
          <CardTitle className="text-xl">{data.title}</CardTitle>
          {data.message && <p className="mt-2 whitespace-pre-wrap rounded-lg bg-muted/50 p-3 text-sm">{data.message}</p>}
        </CardHeader>
        <CardContent className="space-y-4">
          <a href={data.documentUrl} target="_blank" rel="noreferrer" className="flex items-center gap-3 rounded-xl border p-4 hover:bg-muted/40">
            <FileText className="h-8 w-8 text-cyan-700" />
            <div className="min-w-0 flex-1"><p className="font-medium">Ler o documento</p><p className="truncate text-xs text-muted-foreground">Código de integridade (SHA-256): {data.documentSha256.slice(0, 24)}…</p></div>
          </a>
          <div className="space-y-1">
            <p className="text-xs font-medium text-muted-foreground">Partes</p>
            {data.parties.map((p) => (
              <div key={p.name} className="flex items-center justify-between text-sm">
                <span>{p.name} <span className="text-muted-foreground">· {p.role}</span></span>
                <Badge variant={p.status === "signed" ? "default" : "outline"}>{p.status === "signed" ? "Assinou" : p.status === "declined" ? "Recusou" : "Pendente"}</Badge>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {alreadySigned && (
        <Card className="border-emerald-200 bg-emerald-50">
          <CardContent className="p-6 text-center">
            <CheckCircle2 className="mx-auto mb-2 h-10 w-10 text-emerald-600" />
            <p className="font-semibold">Assinatura registrada{data.signer.signedAt ? ` em ${fmtDate(data.signer.signedAt)}` : ""}.</p>
            <p className="mt-1 text-sm text-muted-foreground">{data.status === "completed" ? "Todas as partes assinaram." : "Avisaremos por e-mail quando todos assinarem."}</p>
            {data.manifestUrl && <Button asChild className="mt-4"><a href={data.manifestUrl} target="_blank" rel="noreferrer"><Download className="mr-2 h-4 w-4" />Baixar manifesto de assinaturas</a></Button>}
          </CardContent>
        </Card>
      )}

      {declined && !alreadySigned && <Card><CardContent className="p-6 text-center text-sm">Você recusou esta assinatura. O síndico foi avisado.</CardContent></Card>}

      {!alreadySigned && !declined && data.status !== "pending" && (
        <Card><CardContent className="p-6 text-center text-sm">Esta solicitação não está mais aberta ({data.status === "completed" ? "concluída" : data.status === "cancelled" ? "cancelada pelo síndico" : "encerrada"}).</CardContent></Card>
      )}

      {open && !data.signer.canSignNow && (
        <Card><CardContent className="p-6 text-center text-sm">Este documento segue uma ordem de assinatura. Você receberá um e-mail quando for a sua vez.</CardContent></Card>
      )}

      {open && data.signer.canSignNow && !declining && (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-base"><PenLine className="h-4 w-4" />Assinar como {data.signer.name}</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5"><Label htmlFor="name">Seu nome completo</Label><Input id="name" value={typedName} onChange={(e) => setTypedName(e.target.value)} placeholder={data.signer.name} autoComplete="name" /></div>
              <div className="space-y-1.5"><Label htmlFor="cpf">CPF {data.signer.cpfOnFile ? "*" : "(opcional)"}</Label><Input id="cpf" value={cpf} onChange={(e) => setCpf(e.target.value)} inputMode="numeric" placeholder="000.000.000-00" /></div>
            </div>
            <div className="space-y-1.5"><Label>Sua assinatura</Label><SignaturePad onChange={setSignature} /></div>
            <div className="space-y-2 rounded-xl border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="flex items-center gap-2 text-sm"><Mail className="h-4 w-4 text-cyan-700" />Confirme pelo código enviado a {codeSentTo || data.signer.emailMasked}</p>
                <Button type="button" variant="outline" size="sm" onClick={() => void sendCode()} disabled={busy}>{codeSentTo ? "Reenviar código" : "Enviar código"}</Button>
              </div>
              <Input value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" placeholder="Código de 6 dígitos" className="max-w-[200px] tracking-widest" />
            </div>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1 h-4 w-4" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
              <span>{data.consentText}</span>
            </label>
            <Button className="w-full" onClick={() => void sign()} disabled={busy || !typedName || otp.length !== 6 || !signature || !consent}>
              {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ShieldCheck className="mr-2 h-4 w-4" />}Assinar documento
            </Button>
            <button type="button" className="w-full text-center text-xs text-muted-foreground underline" onClick={() => setDeclining(true)}>Não concordo / quero recusar</button>
          </CardContent>
        </Card>
      )}

      {open && declining && (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">Recusar assinatura</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <Textarea value={declineReason} onChange={(e) => setDeclineReason(e.target.value)} placeholder="Conte ao síndico o motivo" rows={3} />
            <div className="flex gap-2"><Button variant="outline" onClick={() => setDeclining(false)}>Voltar</Button><Button variant="destructive" onClick={() => void decline()} disabled={busy || declineReason.trim().length < 3}>Confirmar recusa</Button></div>
          </CardContent>
        </Card>
      )}

      <p className="text-center text-xs text-muted-foreground">Assinatura eletrônica com validade entre as partes (MP 2.200-2/2001, art. 10, § 2º). Registramos data, hora, IP e dispositivo para a trilha de auditoria. Prazo: {new Date(data.expiresAt).toLocaleDateString("pt-BR")}.</p>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-slate-50 px-4 py-8">
      <div className="mx-auto max-w-2xl space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-cyan-800"><ShieldCheck className="h-5 w-5" />SindCopilot · Assinatura eletrônica</div>
        {children}
      </div>
    </div>
  );
}
