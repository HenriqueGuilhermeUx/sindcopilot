import { useEffect, useState } from "react";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { CheckCircle2, Loader2, Crown, Sparkles, QrCode, ShieldCheck, ArrowUpRight } from "lucide-react";
import { toast } from "sonner";
import { apiUrl } from "@/lib/runtime";
import { PLANS } from "@/shared/plans";
import { CONTACT_EMAIL, PLAN_CATALOG, formatBRL, pricePerCondominium } from "@/shared/plan-catalog";

function formatDate(value?: string | null) {
  if (!value) return null;
  return new Date(value).toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric" });
}

export default function Planos() {
  const { user } = useAuth();
  const billing = trpc.billing.status.useQuery(undefined, { enabled: !!user });
  const checkout = trpc.billing.checkout.useMutation();
  const cancel = trpc.billing.cancel.useMutation();
  const currentPlan = billing.data?.plan || "free";
  const wooviStatus = billing.data?.stripeStatus;
  const [partnerOffer, setPartnerOffer] = useState<any>(null);
  const [cancelReason, setCancelReason] = useState("");
  const referralCode = typeof window !== "undefined" ? localStorage.getItem("sindcopilot_partner_ref") || undefined : undefined;

  useEffect(() => {
    if (!referralCode) return;
    fetch(apiUrl(`/api/partners/offer/${encodeURIComponent(referralCode)}`))
      .then(async response => response.ok ? response.json() : null)
      .then(setPartnerOffer)
      .catch(() => undefined);
  }, [referralCode]);

  const subscribe = async (plan: "starter" | "pro") => {
    try {
      const result = await checkout.mutateAsync({ plan, referralCode });
      if (result.switchPending) {
        toast.success("Troca de plano criada. Seu plano atual continua ativo até o Pix do novo plano ser pago.");
      } else {
        toast.success(result.promoApplied ? "Preço fundador aplicado. Conclua a cobrança Pix para ativar." : "Assinatura Pix criada. Conclua a cobrança para ativar o plano.");
      }
      if (result.url) window.location.href = result.url;
      await billing.refetch();
    } catch (error: any) {
      toast.error(error.message || "Não foi possível criar a assinatura Pix");
    }
  };

  const confirmCancel = async () => {
    try {
      const result = await cancel.mutateAsync({ reason: cancelReason.trim() || undefined });
      const until = formatDate(result.accessUntil);
      toast.success(until ? `Assinatura cancelada. Seu acesso continua até ${until}.` : "Assinatura cancelada. Nenhuma nova cobrança será gerada.");
      setCancelReason("");
      await billing.refetch();
    } catch (error: any) {
      toast.error(error.message || "Não foi possível cancelar agora");
    }
  };

  const currentLabel = currentPlan === "trial" ? "Teste de 7 dias" : currentPlan.charAt(0).toUpperCase() + currentPlan.slice(1);
  const periodEnd = formatDate(billing.data?.periodEnd);
  const isPaid = currentPlan === "starter" || currentPlan === "pro";
  const canCancel = billing.data?.hasSubscription && !billing.data?.cancelAtPeriodEnd && user;
  const promoActive = partnerOffer?.campaign?.remaining > 0;

  return <div className="min-h-screen bg-slate-50 py-12 px-4"><div className="max-w-5xl mx-auto">
    <div className="text-center mb-10">
      <h1 className="text-3xl font-bold text-slate-900 mb-3">Escolha seu plano</h1>
      <p className="text-slate-600">{currentPlan !== "free" ? <span className="flex items-center justify-center gap-2"><Crown className="h-4 w-4 text-amber-500"/>Você está no plano <Badge variant="secondary">{currentLabel}</Badge>{isPaid && billing.data?.valueCents ? <span className="text-sm text-slate-500">· R$ {formatBRL(Number(billing.data.valueCents))}/mês</span> : null}{isPaid && periodEnd && !billing.data?.cancelAtPeriodEnd && <span className="text-sm text-slate-500">· renova em {periodEnd}</span>}</span> : <>A partir de <strong>R$ {formatBRL(pricePerCondominium("starter"))} por condomínio/mês</strong> — menos que uma hora de consultoria.</>}</p>
      {wooviStatus === "pending" && <div className="mt-4 inline-flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-800"><QrCode className="h-4 w-4"/>Assinatura criada. Aguardando o primeiro pagamento Pix.</div>}
      {billing.data?.pendingPlan && <div className="mt-4 inline-flex items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-4 py-2 text-sm text-blue-800"><ArrowUpRight className="h-4 w-4"/>Troca para o plano {billing.data.pendingPlan === "pro" ? "Pro" : "Starter"} aguardando o primeiro Pix. Seu plano atual segue ativo.</div>}
      {billing.data?.cancelAtPeriodEnd && <div className="mt-4 inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm text-slate-700">Assinatura cancelada. Acesso garantido{periodEnd ? ` até ${periodEnd}` : " até o fim do período pago"}. Você pode reativar quando quiser.</div>}
    </div>
    {promoActive && <div className="mb-8 rounded-2xl border border-emerald-200 bg-emerald-50 p-5 text-center"><p className="font-semibold text-emerald-900">Oferta do parceiro {partnerOffer.code}: Starter de R$ {formatBRL(PLANS.starter.priceMonthly)} por R$ {formatBRL(partnerOffer.campaign.promoPriceCents)}/mês durante 12 meses; depois, preço regular automaticamente</p><p className="mt-1 text-sm text-emerald-800">Condição exclusiva para os primeiros {partnerOffer.campaign.maxRedemptions} clientes da campanha. Restam {partnerOffer.campaign.remaining}.</p></div>}
    <div className="grid md:grid-cols-3 gap-8">{PLAN_CATALOG.map(plan => {
      const isCurrent = currentPlan === plan.key;
      const reactivate = isCurrent && billing.data?.cancelAtPeriodEnd;
      const displayPrice = plan.key === "starter" && promoActive ? formatBRL(partnerOffer.campaign.promoPriceCents) : plan.priceCents ? formatBRL(plan.priceCents) : null;
      const perCondo = plan.key !== "scale" && plan.priceCents ? formatBRL(pricePerCondominium(plan.key)) : null;
      return <Card key={plan.key} className={`relative flex flex-col ${plan.popular ? "border-blue-500 border-2 shadow-xl" : "border-slate-200"}`}>
        {plan.popular && <Badge className="absolute -top-3 left-1/2 -translate-x-1/2 bg-blue-600">Mais Popular</Badge>}
        {isCurrent && <Badge className="absolute -top-3 right-4 bg-emerald-600">Seu Plano</Badge>}
        <CardHeader className="text-center"><CardTitle className="text-2xl">{plan.name}</CardTitle><CardDescription>{plan.description}</CardDescription></CardHeader>
        <CardContent className="text-center flex-1"><div className="mb-6">{displayPrice ? <><div className="flex items-baseline justify-center gap-1"><span className="text-sm text-slate-500">R$</span><span className="text-5xl font-bold text-slate-900">{displayPrice}</span><span className="text-slate-500">/mês</span></div>{perCondo && <p className="mt-1 text-xs text-slate-500">≈ R$ {perCondo} por condomínio com a carteira cheia</p>}</> : <div className="text-3xl font-bold text-slate-900 py-2">Sob Consulta</div>}</div><ul className="space-y-3 text-left">{plan.highlights.map(feature => <li key={feature} className="flex items-start gap-2 text-sm"><CheckCircle2 className="h-4 w-4 text-emerald-500 mt-0.5 shrink-0"/><span className="text-slate-700">{feature}</span></li>)}</ul></CardContent>
        <CardFooter>{isCurrent && !reactivate ? <Button className="w-full" variant="secondary" disabled><Sparkles className="h-4 w-4 mr-2"/>Plano Atual</Button> : plan.priceCents ? <Button className={`w-full ${plan.popular ? "bg-blue-600 hover:bg-blue-700" : ""}`} variant={plan.popular ? "default" : "outline"} onClick={() => subscribe(plan.key as "starter" | "pro")} disabled={checkout.isPending}>{checkout.isPending ? <Loader2 className="h-4 w-4 animate-spin mr-2"/> : <QrCode className="h-4 w-4 mr-2"/>}{reactivate ? "Reativar com Pix" : isPaid ? `Mudar para ${plan.name}` : "Assinar com Pix"}</Button> : <Button className="w-full" variant="outline" asChild><a href={`mailto:${CONTACT_EMAIL}?subject=SindCopilot%20Scale`}>Falar com Vendas</a></Button>}</CardFooter>
      </Card>;
    })}</div>
    <div className="mt-8 flex flex-col items-center gap-2 text-center text-sm text-slate-500">
      <p className="flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-emerald-600"/>Pix recorrente via Woovi · sem fidelidade · cancele quando quiser pelo painel.</p>
      <p>Mantenha nome, CPF e telefone atualizados no Perfil antes de assinar.</p>
      {canCancel && <AlertDialog>
        <AlertDialogTrigger asChild><button className="mt-3 text-slate-500 underline underline-offset-4 hover:text-slate-700">Cancelar assinatura</button></AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancelar a assinatura?</AlertDialogTitle>
            <AlertDialogDescription>Não haverá novas cobranças Pix. {isPaid && periodEnd ? `Você continua com acesso completo até ${periodEnd}.` : "Seu acesso pago termina agora."} Seus dados não são apagados e você pode reativar quando quiser.</AlertDialogDescription>
          </AlertDialogHeader>
          <Textarea value={cancelReason} onChange={event => setCancelReason(event.target.value)} maxLength={1000} placeholder="Se puder, conte o motivo (opcional). Isso nos ajuda a melhorar." />
          <AlertDialogFooter>
            <AlertDialogCancel>Manter assinatura</AlertDialogCancel>
            <AlertDialogAction className="bg-rose-600 hover:bg-rose-700" onClick={confirmCancel} disabled={cancel.isPending}>{cancel.isPending ? <Loader2 className="h-4 w-4 animate-spin mr-2"/> : null}Confirmar cancelamento</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>}
    </div>
  </div></div>;
}
