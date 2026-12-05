import { lazy, Suspense, type ReactNode } from "react";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Route, Switch } from "wouter";
import ErrorBoundary from "@/components/ErrorBoundary";
import NexOfficeLauncher from "@/components/NexOfficeLauncher";
import ReferralCapture from "@/components/ReferralCapture";
import { ThemeProvider } from "@/contexts/ThemeContext";
import DashboardLayout from "@/components/DashboardLayout";
import { isNativeApp } from "@/lib/runtime";

const Landing = lazy(() => import("@/pages/Landing"));
const NativeWelcome = lazy(() => import("@/pages/NativeWelcome"));
const Home = lazy(() => import("@/pages/Home"));
const ModoVisita = lazy(() => import("@/pages/ModoVisita"));
const Ocorrencias = lazy(() => import("@/pages/Ocorrencias"));
const Financeiro = lazy(() => import("@/pages/Financeiro"));
const Condominios = lazy(() => import("@/pages/Condominios"));
const CondominioDetail = lazy(() => import("@/pages/CondominioDetail"));
const Unidade360 = lazy(() => import("@/pages/Unidade360"));
const Documentos = lazy(() => import("@/pages/Documentos"));
const Assinaturas = lazy(() => import("@/pages/Assinaturas"));
const Assinar = lazy(() => import("@/pages/Assinar"));
const Historico360 = lazy(() => import("@/pages/Historico360"));
const Compliance = lazy(() => import("@/pages/Compliance"));
const Notificacoes = lazy(() => import("@/pages/Notificacoes"));
const Fornecedores = lazy(() => import("@/pages/Fornecedores360"));
const Assistente = lazy(() => import("@/pages/Assistente"));
const Planos = lazy(() => import("@/pages/Planos"));
const Perfil = lazy(() => import("@/pages/Perfil"));
const Ajudantes = lazy(() => import("@/pages/Ajudantes"));
const Termos = lazy(() => import("@/pages/Termos"));
const Privacidade = lazy(() => import("@/pages/Privacidade"));
const ExclusaoConta = lazy(() => import("@/pages/ExclusaoConta"));
const Login = lazy(() => import("@/pages/Login"));
const Register = lazy(() => import("@/pages/Register"));
const Invite = lazy(() => import("@/pages/Invite"));
const Parceiros = lazy(() => import("@/pages/Parceiros"));
const TermosParceiros = lazy(() => import("@/pages/TermosParceiros"));
const NotFound = lazy(() => import("@/pages/NotFound"));

const RootPage = isNativeApp ? NativeWelcome : Landing;

function LoadingScreen() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background text-muted-foreground">
      Carregando SindCopilot…
    </div>
  );
}

function Private({ children }: { children: ReactNode }) {
  return <DashboardLayout>{children}</DashboardLayout>;
}

export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <TooltipProvider>
          <Toaster richColors position="top-right" />
          <NexOfficeLauncher />
          <ReferralCapture />
          <Suspense fallback={<LoadingScreen />}>
            <Switch>
              <Route path="/" component={RootPage} />
              <Route path="/app" component={NativeWelcome} />
              <Route path="/login" component={Login} />
              <Route path="/cadastro" component={Register} />
              <Route path="/convite/:token" component={Invite} />
              <Route path="/assinar/:token" component={Assinar} />
              <Route path="/termos" component={Termos} />
              <Route path="/privacidade" component={Privacidade} />
              <Route path="/exclusao-de-conta" component={ExclusaoConta} />
              <Route path="/afiliados/termos" component={TermosParceiros} />
              <Route path="/parceiros/termos" component={TermosParceiros} />
              <Route path="/afiliados" component={Parceiros} />
              <Route path="/parceiros" component={Parceiros} />
              <Route path="/dashboard">{() => <Private><Home /></Private>}</Route>
              <Route path="/visitas">{() => <Private><ModoVisita /></Private>}</Route>
              <Route path="/ocorrencias">{() => <Private><Ocorrencias /></Private>}</Route>
              <Route path="/financeiro">{() => <Private><Financeiro /></Private>}</Route>
              <Route path="/condominios/:id/unidades/:unitId">{() => <Private><Unidade360 /></Private>}</Route>
              <Route path="/condominios/:id">{() => <Private><CondominioDetail /></Private>}</Route>
              <Route path="/condominios">{() => <Private><Condominios /></Private>}</Route>
              <Route path="/documentos">{() => <Private><Documentos /></Private>}</Route>
              <Route path="/assinaturas">{() => <Private><Assinaturas /></Private>}</Route>
              <Route path="/historico">{() => <Private><Historico360 /></Private>}</Route>
              <Route path="/compliance">{() => <Private><Compliance /></Private>}</Route>
              <Route path="/notificacoes">{() => <Private><Notificacoes /></Private>}</Route>
              <Route path="/fornecedores">{() => <Private><Fornecedores /></Private>}</Route>
              <Route path="/assistente">{() => <Private><Assistente /></Private>}</Route>
              <Route path="/planos">{() => <Private><Planos /></Private>}</Route>
              <Route path="/perfil">{() => <Private><Perfil /></Private>}</Route>
              <Route path="/ajudantes">{() => <Private><Ajudantes /></Private>}</Route>
              <Route component={NotFound} />
            </Switch>
          </Suspense>
        </TooltipProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}