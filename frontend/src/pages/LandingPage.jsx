import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Bot, Building2, CheckCircle2, Cpu, MessageSquareText, ShieldCheck, Sparkles } from 'lucide-react';
import { DASHBOARD_HOME, fetchPublicEntry, getCurrentUser } from '../api';

const featureCards = [
  {
    title: 'Bots WhatsApp isolados por tenant',
    description: 'Cada empresa opera com runtime, sessão e observabilidade independentes.',
    icon: Bot,
  },
  {
    title: 'Recuperação e QR lifecycle',
    description: 'O runtime já trabalha com estados explícitos, health real e fluxo controlado de reconexão.',
    icon: ShieldCheck,
  },
  {
    title: 'Operação assistida por IA',
    description: 'Nexus combina automação conversacional, fila de atendimento e visão operacional do negócio.',
    icon: Sparkles,
  },
];

const faqItems = [
  {
    question: 'O cadastro já cria a empresa automaticamente?',
    answer: 'Não. Nesta fase o signup gera uma solicitação com status pending_activation para revisão manual.',
  },
  {
    question: 'O provisionamento do WhatsApp é automático?',
    answer: 'Ainda não. A ativação operacional permanece controlada para validar estabilidade multi-tenant.',
  },
  {
    question: 'Posso acompanhar o login e o painel agora?',
    answer: 'Sim. A entrada pública já convive com o painel autenticado, mas a ativação de novas empresas segue assistida.',
  },
];

export default function LandingPage() {
  const currentUser = getCurrentUser();
  const [entry, setEntry] = useState(null);

  useEffect(() => {
    fetchPublicEntry()
      .then(setEntry)
      .catch(() => setEntry(null));
  }, []);

  return (
    <div className="min-h-screen bg-[#05070b] text-white overflow-hidden">
      <div className="absolute inset-0 pointer-events-none">
        <div className="absolute top-[-12rem] left-[-8rem] h-[28rem] w-[28rem] rounded-full bg-emerald-500/14 blur-[140px]" />
        <div className="absolute right-[-8rem] top-[8rem] h-[24rem] w-[24rem] rounded-full bg-cyan-400/10 blur-[140px]" />
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_top,rgba(16,185,129,0.08),transparent_40%),linear-gradient(180deg,#05070b_0%,#081018_45%,#05070b_100%)]" />
      </div>

      <div className="relative mx-auto max-w-7xl px-6 py-8 sm:px-10">
        <header className="flex flex-col gap-4 rounded-[2rem] border border-white/8 bg-white/[0.03] px-6 py-5 backdrop-blur-xl sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-[11px] font-black uppercase tracking-[0.35em] text-emerald-300/80">Nexus Product Entry</p>
            <h1 className="mt-2 text-2xl font-black uppercase tracking-tight sm:text-3xl">Nexus</h1>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Link
              to="/login"
              className="rounded-2xl border border-white/10 px-5 py-3 text-sm font-black uppercase tracking-[0.18em] text-neutral-200 transition hover:border-white/25 hover:text-white"
            >
              Entrar
            </Link>
            <Link
              to={currentUser ? DASHBOARD_HOME : '/signup'}
              className="inline-flex items-center gap-2 rounded-2xl bg-emerald-400 px-5 py-3 text-sm font-black uppercase tracking-[0.18em] text-[#03110c] transition hover:translate-y-[-1px] hover:bg-emerald-300"
            >
              {currentUser ? 'Abrir Painel' : 'Criar Conta'}
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </header>

        <section className="grid gap-10 px-1 py-16 lg:grid-cols-[1.1fr_0.9fr] lg:items-center">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-emerald-400/25 bg-emerald-400/8 px-4 py-2 text-[11px] font-black uppercase tracking-[0.3em] text-emerald-200">
              <Cpu className="h-4 w-4" />
              {entry?.product?.headline || 'AI-Powered WhatsApp Business Automation Platform'}
            </div>

            <h2 className="mt-6 max-w-4xl text-5xl font-black uppercase leading-[0.95] tracking-[-0.05em] text-white sm:text-6xl lg:text-7xl">
              Operação WhatsApp multi-tenant com entrada pública controlada.
            </h2>

            <p className="mt-6 max-w-2xl text-lg leading-8 text-neutral-300">
              Nexus já roda múltiplos bots em paralelo com isolamento por tenant. A Fase 8.5 abre a camada pública do produto
              enquanto mantém a ativação operacional sob revisão manual.
            </p>

            <div className="mt-8 flex flex-wrap gap-4">
              <Link
                to={currentUser ? DASHBOARD_HOME : '/signup'}
                className="inline-flex items-center gap-2 rounded-2xl bg-white px-6 py-4 text-sm font-black uppercase tracking-[0.18em] text-[#081018] transition hover:bg-emerald-100"
              >
                {currentUser ? 'Ir para o painel' : 'Solicitar ativação'}
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                to="/login"
                className="rounded-2xl border border-white/12 px-6 py-4 text-sm font-black uppercase tracking-[0.18em] text-neutral-200 transition hover:border-emerald-300/35 hover:text-white"
              >
                Entrar
              </Link>
            </div>
          </div>

          <div className="grid gap-4">
            <div className="rounded-[2rem] border border-white/8 bg-white/[0.04] p-6 backdrop-blur-xl">
              <p className="text-[11px] font-black uppercase tracking-[0.28em] text-emerald-200">Status da Fase</p>
              <div className="mt-6 grid gap-4 sm:grid-cols-2">
                <div className="rounded-3xl border border-white/8 bg-black/20 p-5">
                  <p className="text-[11px] uppercase tracking-[0.24em] text-neutral-500">Provisionamento</p>
                  <p className="mt-2 text-2xl font-black uppercase text-white">Manual Review</p>
                </div>
                <div className="rounded-3xl border border-white/8 bg-black/20 p-5">
                  <p className="text-[11px] uppercase tracking-[0.24em] text-neutral-500">Tenant Lab</p>
                  <p className="mt-2 text-2xl font-black uppercase text-white">A, B, C</p>
                </div>
              </div>
            </div>

            <div className="rounded-[2rem] border border-white/8 bg-gradient-to-br from-white/[0.06] to-white/[0.02] p-6">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="text-[11px] font-black uppercase tracking-[0.28em] text-neutral-400">Benefício imediato</p>
                  <h3 className="mt-2 text-2xl font-black uppercase tracking-tight">Entrada do produto sem abrir mão do controle operacional</h3>
                </div>
                <Building2 className="h-10 w-10 text-emerald-300" />
              </div>
              <div className="mt-6 space-y-3 text-sm leading-7 text-neutral-300">
                <p>Nexus ganha presença pública, login consistente e captação inicial de empresas.</p>
                <p>Ao mesmo tempo, o runtime continua protegido contra provisionamento prematuro e loops de sessão.</p>
              </div>
            </div>
          </div>
        </section>

        <section className="grid gap-5 md:grid-cols-3">
          {featureCards.map(({ title, description, icon: Icon }) => (
            <article key={title} className="rounded-[2rem] border border-white/8 bg-white/[0.04] p-6 backdrop-blur-xl">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-400/12 text-emerald-300">
                <Icon className="h-6 w-6" />
              </div>
              <h3 className="mt-5 text-xl font-black uppercase tracking-tight">{title}</h3>
              <p className="mt-3 text-sm leading-7 text-neutral-300">{description}</p>
            </article>
          ))}
        </section>

        <section className="mt-20 grid gap-12 lg:grid-cols-2">
          <div className="rounded-[2rem] border border-white/8 bg-white/[0.04] p-8">
            <p className="text-[11px] font-black uppercase tracking-[0.28em] text-emerald-200">Como Funciona</p>
            <div className="mt-6 space-y-6">
              {[
                'A empresa envia a solicitação inicial pelo signup público.',
                'A solicitação entra em pending_activation para revisão operacional.',
                'Após validação manual, o time segue com ativação controlada do tenant.',
              ].map((step, index) => (
                <div key={step} className="flex gap-4">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-white text-sm font-black text-[#04110d]">{index + 1}</div>
                  <p className="pt-2 text-sm leading-7 text-neutral-300">{step}</p>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-[2rem] border border-emerald-300/15 bg-gradient-to-br from-emerald-300/10 to-cyan-300/6 p-8">
            <p className="text-[11px] font-black uppercase tracking-[0.28em] text-emerald-100">Pricing</p>
            <h3 className="mt-4 text-3xl font-black uppercase tracking-tight">Placeholder estratégico</h3>
            <p className="mt-4 max-w-xl text-sm leading-7 text-neutral-200">
              A política comercial definitiva permanece em definição. Nesta fase, o foco é validar estabilidade operacional e
              maturar o pipeline de ativação antes de abrir billing e auto-provisioning.
            </p>
            <div className="mt-6 inline-flex items-center gap-2 rounded-full border border-white/12 bg-black/20 px-4 py-2 text-[11px] font-black uppercase tracking-[0.24em] text-neutral-200">
              Modelo atual: ativação assistida
            </div>
          </div>
        </section>

        <section className="mt-20 grid gap-6 lg:grid-cols-[0.9fr_1.1fr]">
          <div className="rounded-[2rem] border border-white/8 bg-white/[0.04] p-8">
            <p className="text-[11px] font-black uppercase tracking-[0.28em] text-emerald-200">Benefícios</p>
            <div className="mt-6 space-y-4">
              {[
                'Observabilidade real para cada tenant',
                'Diagnóstico objetivo do estado do bot',
                'Entrada comercial sem habilitar automação irreversível',
                'Base pronta para onboarding SaaS futuro',
              ].map((item) => (
                <div key={item} className="flex items-start gap-3">
                  <CheckCircle2 className="mt-1 h-5 w-5 shrink-0 text-emerald-300" />
                  <p className="text-sm leading-7 text-neutral-300">{item}</p>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-[2rem] border border-white/8 bg-white/[0.04] p-8">
            <p className="text-[11px] font-black uppercase tracking-[0.28em] text-emerald-200">FAQ</p>
            <div className="mt-6 space-y-5">
              {faqItems.map((item) => (
                <div key={item.question} className="rounded-3xl border border-white/8 bg-black/20 p-5">
                  <h3 className="text-sm font-black uppercase tracking-[0.16em] text-white">{item.question}</h3>
                  <p className="mt-3 text-sm leading-7 text-neutral-300">{item.answer}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="mt-20 rounded-[2.5rem] border border-white/8 bg-white/[0.05] px-8 py-10 text-center">
          <div className="mx-auto max-w-3xl">
            <p className="text-[11px] font-black uppercase tracking-[0.3em] text-emerald-200">CTA</p>
            <h3 className="mt-4 text-4xl font-black uppercase tracking-[-0.04em] text-white">Pronto para entrar na fila de ativação do Nexus?</h3>
            <p className="mt-4 text-sm leading-7 text-neutral-300">
              A empresa entra no pipeline de onboarding com status controlado, sem criação automática de tenant nesta etapa.
            </p>
            <div className="mt-8 flex flex-wrap items-center justify-center gap-4">
              <Link
                to={currentUser ? DASHBOARD_HOME : '/signup'}
                className="inline-flex items-center gap-2 rounded-2xl bg-emerald-400 px-6 py-4 text-sm font-black uppercase tracking-[0.18em] text-[#04110d] transition hover:bg-emerald-300"
              >
                {currentUser ? 'Abrir Painel' : 'Criar Conta'}
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                to="/login"
                className="rounded-2xl border border-white/12 px-6 py-4 text-sm font-black uppercase tracking-[0.18em] text-neutral-200 transition hover:border-white/20 hover:text-white"
              >
                Entrar
              </Link>
            </div>
          </div>
        </section>

        <footer className="pb-6 pt-12 text-center text-[11px] font-black uppercase tracking-[0.28em] text-neutral-500">
          Nexus Modular v2.3.9
          <div className="mt-3 flex items-center justify-center gap-3 text-neutral-600">
            <MessageSquareText className="h-4 w-4" />
            Entrada pública ativa. Provisionamento SaaS ainda bloqueado.
          </div>
        </footer>
      </div>
    </div>
  );
}
