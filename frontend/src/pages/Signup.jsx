import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ArrowRight, BadgeCheck, Building2, LoaderCircle, Mail, MessageSquare, Phone, ShieldCheck, UserRound } from 'lucide-react';
import { submitSignupRequest } from '../api';

const initialForm = {
  companyName: '',
  contactName: '',
  contactEmail: '',
  contactPhone: '',
  whatsappNumber: '',
  requestedPlan: 'manual_review',
  notes: '',
};

export default function Signup() {
  const [form, setForm] = useState(initialForm);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(null);

  const canSubmit = useMemo(() => (
    form.companyName.trim() &&
    form.contactName.trim() &&
    form.contactEmail.trim()
  ), [form]);

  const updateField = (field) => (event) => {
    setForm((current) => ({ ...current, [field]: event.target.value }));
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!canSubmit) {
      setError('Preencha empresa, responsável e e-mail para continuar.');
      return;
    }

    try {
      setLoading(true);
      setError('');
      const response = await submitSignupRequest(form);
      setSuccess(response);
      setForm(initialForm);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#05070b] text-white">
      <div className="absolute inset-0 pointer-events-none">
        <div className="absolute left-[-8rem] top-[-8rem] h-[24rem] w-[24rem] rounded-full bg-emerald-400/12 blur-[120px]" />
        <div className="absolute bottom-[-8rem] right-[-8rem] h-[24rem] w-[24rem] rounded-full bg-cyan-300/10 blur-[120px]" />
      </div>

      <div className="relative mx-auto grid min-h-screen max-w-7xl gap-8 px-6 py-8 lg:grid-cols-[0.9fr_1.1fr] lg:items-center">
        <section className="rounded-[2.5rem] border border-white/8 bg-white/[0.05] p-8 backdrop-blur-xl">
          <Link to="/" className="inline-flex items-center gap-2 text-[11px] font-black uppercase tracking-[0.26em] text-neutral-400 transition hover:text-white">
            <ArrowLeft className="h-4 w-4" />
            Voltar para Landing
          </Link>

          <div className="mt-10">
            <p className="text-[11px] font-black uppercase tracking-[0.28em] text-emerald-200">Signup Controlado</p>
            <h1 className="mt-4 text-4xl font-black uppercase tracking-[-0.04em] text-white">
              Crie a sua solicitação inicial de ativação.
            </h1>
            <p className="mt-5 text-sm leading-7 text-neutral-300">
              Nesta fase, o formulário gera apenas uma solicitação com status <span className="font-black text-emerald-200">pending_activation</span>.
              Ainda não existe provisionamento automático de tenant, cobrança ou criação automática de container.
            </p>
          </div>

          <div className="mt-10 space-y-4">
            {[
              'Abertura do pedido comercial e operacional em uma única etapa.',
              'Triagem manual para manter o ambiente multi-tenant sob observação controlada.',
              'Base pronta para onboarding SaaS futuro sem comprometer a estabilidade atual.',
            ].map((item) => (
              <div key={item} className="flex items-start gap-3 rounded-3xl border border-white/8 bg-black/20 p-4">
                <ShieldCheck className="mt-1 h-5 w-5 shrink-0 text-emerald-300" />
                <p className="text-sm leading-7 text-neutral-300">{item}</p>
              </div>
            ))}
          </div>

          <div className="mt-10 rounded-[2rem] border border-emerald-300/15 bg-emerald-300/8 p-5">
            <p className="text-[11px] font-black uppercase tracking-[0.26em] text-emerald-100">Status esperado</p>
            <div className="mt-3 inline-flex items-center gap-2 rounded-full border border-white/10 bg-black/20 px-4 py-2 text-xs font-black uppercase tracking-[0.22em] text-white">
              <BadgeCheck className="h-4 w-4 text-emerald-300" />
              pending_activation
            </div>
          </div>
        </section>

        <section className="rounded-[2.5rem] border border-white/8 bg-[#0b1017]/90 p-8 shadow-2xl shadow-emerald-950/20">
          {success ? (
            <div className="space-y-6">
              <div className="inline-flex h-16 w-16 items-center justify-center rounded-3xl bg-emerald-400/15 text-emerald-300">
                <BadgeCheck className="h-9 w-9" />
              </div>
              <div>
                <p className="text-[11px] font-black uppercase tracking-[0.28em] text-emerald-200">Solicitação criada</p>
                <h2 className="mt-3 text-3xl font-black uppercase tracking-tight text-white">Entrada registrada com sucesso</h2>
                <p className="mt-4 text-sm leading-7 text-neutral-300">{success.nextStep}</p>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="rounded-3xl border border-white/8 bg-black/20 p-5">
                  <p className="text-[11px] uppercase tracking-[0.22em] text-neutral-500">Request ID</p>
                  <p className="mt-2 break-all text-sm font-black text-white">{success.request?.id}</p>
                </div>
                <div className="rounded-3xl border border-white/8 bg-black/20 p-5">
                  <p className="text-[11px] uppercase tracking-[0.22em] text-neutral-500">Status</p>
                  <p className="mt-2 text-sm font-black uppercase text-emerald-200">{success.request?.status}</p>
                </div>
                <div className="rounded-3xl border border-white/8 bg-black/20 p-5">
                  <p className="text-[11px] uppercase tracking-[0.22em] text-neutral-500">Empresa</p>
                  <p className="mt-2 text-sm font-black text-white">{success.request?.companyName}</p>
                </div>
                <div className="rounded-3xl border border-white/8 bg-black/20 p-5">
                  <p className="text-[11px] uppercase tracking-[0.22em] text-neutral-500">Slug</p>
                  <p className="mt-2 text-sm font-black text-white">{success.request?.companySlug}</p>
                </div>
              </div>

              <div className="flex flex-wrap gap-4">
                <button
                  type="button"
                  onClick={() => setSuccess(null)}
                  className="rounded-2xl border border-white/12 px-5 py-3 text-sm font-black uppercase tracking-[0.18em] text-neutral-200 transition hover:border-white/25 hover:text-white"
                >
                  Nova solicitação
                </button>
                <Link
                  to="/login"
                  className="inline-flex items-center gap-2 rounded-2xl bg-emerald-400 px-5 py-3 text-sm font-black uppercase tracking-[0.18em] text-[#04110d] transition hover:bg-emerald-300"
                >
                  Ir para Login
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </div>
            </div>
          ) : (
            <>
              <div>
                <p className="text-[11px] font-black uppercase tracking-[0.28em] text-emerald-200">Formulário Inicial</p>
                <h2 className="mt-3 text-3xl font-black uppercase tracking-tight text-white">Solicitação de cadastro</h2>
                <p className="mt-4 text-sm leading-7 text-neutral-300">
                  Preencha os dados da empresa e do responsável. O pedido entra em revisão manual para ativação controlada.
                </p>
              </div>

              <form onSubmit={handleSubmit} className="mt-8 space-y-5">
                <div className="grid gap-5 md:grid-cols-2">
                  <label className="space-y-2">
                    <span className="text-[11px] font-black uppercase tracking-[0.24em] text-neutral-400">Empresa</span>
                    <div className="relative">
                      <Building2 className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-500" />
                      <input
                        value={form.companyName}
                        onChange={updateField('companyName')}
                        className="w-full rounded-2xl border border-white/8 bg-black/20 py-4 pl-11 pr-4 text-sm text-white outline-none transition focus:border-emerald-300/40"
                        placeholder="Nexus Studio"
                        required
                      />
                    </div>
                  </label>

                  <label className="space-y-2">
                    <span className="text-[11px] font-black uppercase tracking-[0.24em] text-neutral-400">Responsável</span>
                    <div className="relative">
                      <UserRound className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-500" />
                      <input
                        value={form.contactName}
                        onChange={updateField('contactName')}
                        className="w-full rounded-2xl border border-white/8 bg-black/20 py-4 pl-11 pr-4 text-sm text-white outline-none transition focus:border-emerald-300/40"
                        placeholder="Nome do responsável"
                        required
                      />
                    </div>
                  </label>

                  <label className="space-y-2">
                    <span className="text-[11px] font-black uppercase tracking-[0.24em] text-neutral-400">E-mail</span>
                    <div className="relative">
                      <Mail className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-500" />
                      <input
                        type="email"
                        value={form.contactEmail}
                        onChange={updateField('contactEmail')}
                        className="w-full rounded-2xl border border-white/8 bg-black/20 py-4 pl-11 pr-4 text-sm text-white outline-none transition focus:border-emerald-300/40"
                        placeholder="responsavel@empresa.com"
                        required
                      />
                    </div>
                  </label>

                  <label className="space-y-2">
                    <span className="text-[11px] font-black uppercase tracking-[0.24em] text-neutral-400">Telefone</span>
                    <div className="relative">
                      <Phone className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-500" />
                      <input
                        value={form.contactPhone}
                        onChange={updateField('contactPhone')}
                        className="w-full rounded-2xl border border-white/8 bg-black/20 py-4 pl-11 pr-4 text-sm text-white outline-none transition focus:border-emerald-300/40"
                        placeholder="(11) 99999-9999"
                      />
                    </div>
                  </label>

                  <label className="space-y-2">
                    <span className="text-[11px] font-black uppercase tracking-[0.24em] text-neutral-400">WhatsApp de teste</span>
                    <div className="relative">
                      <MessageSquare className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-500" />
                      <input
                        value={form.whatsappNumber}
                        onChange={updateField('whatsappNumber')}
                        className="w-full rounded-2xl border border-white/8 bg-black/20 py-4 pl-11 pr-4 text-sm text-white outline-none transition focus:border-emerald-300/40"
                        placeholder="+55 11 99999-9999"
                      />
                    </div>
                  </label>

                  <label className="space-y-2">
                    <span className="text-[11px] font-black uppercase tracking-[0.24em] text-neutral-400">Plano</span>
                    <select
                      value={form.requestedPlan}
                      onChange={updateField('requestedPlan')}
                      className="w-full rounded-2xl border border-white/8 bg-black/20 px-4 py-4 text-sm text-white outline-none transition focus:border-emerald-300/40"
                    >
                      <option value="manual_review">Manual Review</option>
                      <option value="pilot">Pilot</option>
                      <option value="enterprise">Enterprise</option>
                    </select>
                  </label>
                </div>

                <label className="space-y-2">
                  <span className="text-[11px] font-black uppercase tracking-[0.24em] text-neutral-400">Contexto inicial</span>
                  <textarea
                    value={form.notes}
                    onChange={updateField('notes')}
                    rows={5}
                    className="w-full rounded-3xl border border-white/8 bg-black/20 px-4 py-4 text-sm text-white outline-none transition focus:border-emerald-300/40"
                    placeholder="Descreva o cenário da empresa, volume esperado e objetivos do uso do WhatsApp."
                  />
                </label>

                {error && (
                  <div className="rounded-3xl border border-rose-400/20 bg-rose-400/10 px-4 py-4 text-sm leading-7 text-rose-100">
                    {error}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading || !canSubmit}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-emerald-400 px-5 py-4 text-sm font-black uppercase tracking-[0.18em] text-[#04110d] transition hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {loading ? (
                    <>
                      <LoaderCircle className="h-5 w-5 animate-spin" />
                      Enviando solicitação
                    </>
                  ) : (
                    <>
                      Criar Solicitação
                      <ArrowRight className="h-4 w-4" />
                    </>
                  )}
                </button>
              </form>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
