import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { PLANS } from "@/shared/plans";
import { formatBRL } from "@/shared/plan-catalog";

type SliderProps = {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  suffix: string;
  onChange: (value: number) => void;
};

function Slider({ label, value, min, max, step, suffix, onChange }: SliderProps) {
  return (
    <label className="block">
      <div className="mb-2 flex items-center justify-between text-sm">
        <span className="font-medium text-slate-700">{label}</span>
        <span className="font-semibold text-slate-900">{value.toLocaleString("pt-BR")} {suffix}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={event => onChange(Number(event.target.value))}
        className="w-full accent-blue-600"
      />
    </label>
  );
}

/**
 * Estimativa transparente: todas as premissas ficam visíveis e ajustáveis pelo visitante.
 */
export function RoiCalculator() {
  const [condos, setCondos] = useState(6);
  const [hoursPerCondo, setHoursPerCondo] = useState(3);
  const [hourValue, setHourValue] = useState(80);
  const [savingPercent, setSavingPercent] = useState(25);

  const result = useMemo(() => {
    const monthlyHours = condos * hoursPerCondo * 4.3;
    const savedHours = monthlyHours * (savingPercent / 100);
    const savedValueCents = Math.round(savedHours * hourValue * 100);
    const planKey = condos <= PLANS.starter.maxCondominiums ? "starter" : condos <= PLANS.pro.maxCondominiums ? "pro" : "scale";
    const planCents = planKey === "scale" ? null : Number(PLANS[planKey].priceMonthly);
    const multiple = planCents ? savedValueCents / planCents : null;
    return { savedHours, savedValueCents, planKey, planCents, multiple };
  }, [condos, hoursPerCondo, hourValue, savingPercent]);

  const planName = result.planKey === "starter" ? "Starter" : result.planKey === "pro" ? "Pro" : "Scale";

  return (
    <section id="calculadora" className="bg-white py-20">
      <div className="container mx-auto px-4">
        <div className="mb-12 text-center">
          <Badge variant="outline" className="mb-4">Calculadora</Badge>
          <h2 className="text-3xl font-bold text-slate-900 md:text-4xl">Quanto vale o seu tempo administrativo?</h2>
          <p className="mx-auto mt-3 max-w-2xl text-slate-600">Ajuste com a sua realidade. É uma estimativa: todas as premissas estão à vista.</p>
        </div>
        <div className="mx-auto grid max-w-5xl gap-8 rounded-3xl border border-slate-200 bg-slate-50 p-6 shadow-sm md:grid-cols-2 md:p-10">
          <div className="space-y-6">
            <Slider label="Condomínios na carteira" value={condos} min={1} max={30} step={1} suffix="" onChange={setCondos} />
            <Slider label="Horas por semana em tarefas administrativas, por condomínio" value={hoursPerCondo} min={1} max={10} step={0.5} suffix="h" onChange={setHoursPerCondo} />
            <Slider label="Quanto vale a sua hora" value={hourValue} min={30} max={300} step={10} suffix="R$" onChange={setHourValue} />
            <Slider label="Parte desse tempo que você automatiza ou organiza melhor" value={savingPercent} min={5} max={50} step={5} suffix="%" onChange={setSavingPercent} />
          </div>
          <div className="flex flex-col justify-center rounded-2xl bg-gradient-to-br from-slate-900 to-blue-950 p-8 text-white">
            <p className="text-sm uppercase tracking-widest text-blue-200">Estimativa mensal</p>
            <p className="mt-3 text-4xl font-bold">{Math.round(result.savedHours).toLocaleString("pt-BR")} horas</p>
            <p className="text-blue-100">liberadas por mês</p>
            <p className="mt-6 text-3xl font-bold text-cyan-300">R$ {formatBRL(result.savedValueCents)}</p>
            <p className="text-blue-100">em tempo que volta para captar e atender condomínios</p>
            <div className="mt-6 border-t border-white/10 pt-5 text-sm text-slate-300">
              {result.planCents ? (
                <p>Plano indicado: <strong className="text-white">{planName}</strong> por R$ {formatBRL(result.planCents)}/mês{result.multiple && result.multiple >= 1 ? <> — retorno estimado de <strong className="text-white">{result.multiple.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}x</strong> o valor do plano.</> : "."}</p>
              ) : (
                <p>Para mais de {PLANS.pro.maxCondominiums} condomínios, o plano indicado é o <strong className="text-white">Scale</strong>, com condições sob consulta.</p>
              )}
            </div>
            <Button size="lg" className="mt-6 bg-white text-slate-900 hover:bg-blue-50" asChild>
              <a href="/cadastro">Testar 7 dias grátis</a>
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}
