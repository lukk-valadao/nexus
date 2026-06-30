import { useEffect, useMemo, useState } from 'react';
import {
  BadgeCheck,
  Ban,
  Building2,
  CheckCircle2,
  Clock3,
  KeyRound,
  Mail,
  MessageSquare,
  Phone,
  RefreshCw,
  ShieldAlert,
  UserRound,
  XCircle,
} from 'lucide-react';
import { API_URL, fetchWithAuth } from '../api';
import { useAuth } from '../auth/AuthContext';
import { canAccessAdminPanel, getUserRole } from '../auth/roles';

const emptyApprovalForm = {
  temporaryPassword: '',
  reviewNotes: '',
};

const emptyRejectionForm = {
  reason: '',
  reviewNotes: '',
};

function normalizeOptionalField(value) {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function buildApprovalPayload(form) {
  return {
    temporaryPassword: normalizeOptionalField(form.temporaryPassword),
    reviewNotes: normalizeOptionalField(form.reviewNotes),
  };
}

function buildRejectionPayload(form) {
  return {
    reason: normalizeOptionalField(form.reason),
    reviewNotes: normalizeOptionalField(form.reviewNotes),
  };
}

function compactPayload(payload) {
  return Object.fromEntries(
    Object.entries(payload).filter(([, value]) => value !== undefined)
  );
}

function formatApiError(data, fallbackMessage) {
  if (Array.isArray(data?.details) && data.details.length > 0) {
    return data.details
      .map((detail) => {
        const field = detail.field ? `${detail.field}: ` : '';
        return `${field}${detail.message}`;
      })
      .join(' | ');
  }

  return data?.error || fallbackMessage;
}

function formatDateTime(value) {
  if (!value) return '-';

  try {
    return new Intl.DateTimeFormat('pt-BR', {
      dateStyle: 'short',
      timeStyle: 'short',
    }).format(new Date(value));
  } catch {
    return value;
  }
}

function statusBadge(status) {
  if (status === 'approved') {
    return {
      label: 'Aprovada',
      className: 'border-emerald-400/20 bg-emerald-400/10 text-emerald-300',
      icon: BadgeCheck,
    };
  }

  if (status === 'rejected') {
    return {
      label: 'Rejeitada',
      className: 'border-red-400/20 bg-red-400/10 text-red-300',
      icon: XCircle,
    };
  }

  return {
    label: 'Pendente',
    className: 'border-amber-400/20 bg-amber-400/10 text-amber-200',
    icon: Clock3,
  };
}

function buildInitialContext(request) {
  const lines = [];

  if (request.notes) {
    lines.push(request.notes);
  }

  if (request.metadata?.source) {
    lines.push(`origem: ${request.metadata.source}`);
  }

  if (request.metadata?.entryLayer) {
    lines.push(`camada: ${request.metadata.entryLayer}`);
  }

  if (request.metadata?.requestedAt) {
    lines.push(`capturado em ${formatDateTime(request.metadata.requestedAt)}`);
  }

  return lines.length ? lines.join(' • ') : 'Sem contexto adicional';
}

function ActionModal({
  open,
  title,
  description,
  confirmLabel,
  confirmTone = 'emerald',
  submitting,
  onClose,
  onSubmit,
  children,
}) {
  if (!open) return null;

  const buttonClassName = confirmTone === 'red'
    ? 'border-red-500/30 bg-red-500/15 text-red-200 hover:bg-red-500/25'
    : 'border-emerald-500/30 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="w-full max-w-xl rounded-[2rem] border border-white/10 bg-[#0d1117] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-[11px] font-black uppercase tracking-[0.24em] text-neutral-400">Administracao manual</p>
            <h3 className="mt-2 text-2xl font-black uppercase tracking-tight text-white">{title}</h3>
            <p className="mt-3 text-sm leading-6 text-neutral-300">{description}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-2xl border border-white/10 px-3 py-2 text-sm text-neutral-400 transition hover:text-white"
          >
            Fechar
          </button>
        </div>

        <form onSubmit={onSubmit} className="mt-6 space-y-4">
          {children}

          <div className="flex flex-wrap justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-2xl border border-white/10 px-4 py-3 text-sm font-bold text-neutral-300 transition hover:border-white/20 hover:text-white"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={submitting}
              className={`rounded-2xl border px-4 py-3 text-sm font-black uppercase tracking-[0.16em] transition ${buttonClassName}`}
            >
              {submitting ? 'Processando...' : confirmLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default function RegistrationRequests() {
  const { user: currentUser } = useAuth();
  const allowed = canAccessAdminPanel(currentUser);
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState(null);
  const [selectedRequest, setSelectedRequest] = useState(null);
  const [activeModal, setActiveModal] = useState(null);
  const [approvalForm, setApprovalForm] = useState(emptyApprovalForm);
  const [rejectionForm, setRejectionForm] = useState(emptyRejectionForm);
  const [submittingApproval, setSubmittingApproval] = useState(false);
  const [submittingRejection, setSubmittingRejection] = useState(false);
  const [approvalError, setApprovalError] = useState('');
  const [rejectionError, setRejectionError] = useState('');

  const pendingCount = useMemo(
    () => requests.filter((item) => item.status === 'pending_activation').length,
    [requests]
  );

  const loadRequests = async ({ silent = false } = {}) => {
    if (!allowed) return;

    try {
      if (silent) setRefreshing(true);
      else setLoading(true);

      const response = await fetchWithAuth(`${API_URL}/api/admin/registration-requests`);
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(data.error || 'Falha ao carregar solicitações.');
      }

      setRequests(data.requests || []);
      setError('');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    loadRequests();
  }, []);

  const closeApprovalModal = () => {
    setActiveModal(null);
    setSelectedRequest(null);
    setApprovalForm(emptyApprovalForm);
    setApprovalError('');
  };

  const closeRejectionModal = () => {
    setActiveModal(null);
    setSelectedRequest(null);
    setRejectionForm(emptyRejectionForm);
    setRejectionError('');
  };

  const handleApprove = async (event) => {
    event.preventDefault();
    if (!selectedRequest) return;

    const payload = compactPayload(buildApprovalPayload(approvalForm));
    if (payload.temporaryPassword && payload.temporaryPassword.length < 8) {
      setApprovalError('A senha temporária precisa ter pelo menos 8 caracteres.');
      return;
    }

    try {
      setSubmittingApproval(true);
      setApprovalError('');
      const response = await fetchWithAuth(`${API_URL}/api/admin/registration-requests/${selectedRequest.id}/approve`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(formatApiError(data, 'Falha ao aprovar solicitação.'));
      }

      setFeedback({
        type: 'success',
        text: `Solicitação aprovada. Empresa ${data.company?.name} criada, usuário ${data.user?.email} liberado e bot mantido como não provisionado.`,
        temporaryPassword: data.temporaryPassword,
        generatedPassword: data.generatedPassword,
      });
      closeApprovalModal();
      await loadRequests({ silent: true });
    } catch (err) {
      setApprovalError(err.message);
      setFeedback({ type: 'error', text: err.message });
    } finally {
      setSubmittingApproval(false);
    }
  };

  const handleReject = async (event) => {
    event.preventDefault();
    if (!selectedRequest) return;

    const payload = compactPayload(buildRejectionPayload(rejectionForm));

    try {
      setSubmittingRejection(true);
      setRejectionError('');
      const response = await fetchWithAuth(`${API_URL}/api/admin/registration-requests/${selectedRequest.id}/reject`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(formatApiError(data, 'Falha ao rejeitar solicitação.'));
      }

      setFeedback({
        type: 'success',
        text: `Solicitação ${data.request?.companyName || selectedRequest.companyName} marcada como rejeitada.`,
      });
      closeRejectionModal();
      await loadRequests({ silent: true });
    } catch (err) {
      setRejectionError(err.message);
      setFeedback({ type: 'error', text: err.message });
    } finally {
      setSubmittingRejection(false);
    }
  };

  if (!allowed) {
    return (
      <div className="space-y-6">
        <div className="rounded-[2rem] border border-red-500/15 bg-red-500/8 p-8">
          <div className="flex items-center gap-4">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-red-500/20 bg-red-500/10">
              <ShieldAlert className="h-7 w-7 text-red-300" />
            </div>
            <div>
              <p className="text-[11px] font-black uppercase tracking-[0.24em] text-red-200">Acesso restrito</p>
              <h1 className="mt-1 text-2xl font-black uppercase tracking-tight text-white">Solicitações de cadastro</h1>
            </div>
          </div>
          <p className="mt-5 max-w-2xl text-sm leading-7 text-neutral-300">
            Esta área administrativa está disponível apenas para perfis visuais administrativos (`company_admin` ou `superadmin`).
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 text-white">
      <section className="rounded-[2rem] border border-white/8 bg-[#0b1017] p-6 shadow-2xl shadow-black/20">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-[11px] font-black uppercase tracking-[0.26em] text-emerald-200">Painel Administrativo</p>
            <h1 className="mt-2 text-3xl font-black uppercase tracking-tight text-white">Solicitações de cadastro</h1>
            <p className="mt-3 max-w-3xl text-sm leading-7 text-neutral-300">
              Aprove ou rejeite entradas vindas do `/signup` sem acionar billing, container, bot, provisioning automático ou runtime WhatsApp.
            </p>
          </div>

          <button
            type="button"
            onClick={() => loadRequests({ silent: true })}
            className="inline-flex items-center gap-2 rounded-2xl border border-white/10 bg-black/20 px-4 py-3 text-sm font-bold text-neutral-200 transition hover:border-white/20 hover:text-white"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
            Atualizar
          </button>
        </div>

        <div className="mt-6 grid gap-4 md:grid-cols-3">
          <div className="rounded-3xl border border-white/8 bg-black/20 p-5">
            <p className="text-[11px] uppercase tracking-[0.22em] text-neutral-500">Pendentes</p>
            <p className="mt-3 text-4xl font-black text-white">{pendingCount}</p>
          </div>
          <div className="rounded-3xl border border-white/8 bg-black/20 p-5">
            <p className="text-[11px] uppercase tracking-[0.22em] text-neutral-500">Total em fila</p>
            <p className="mt-3 text-4xl font-black text-white">{requests.length}</p>
          </div>
          <div className="rounded-3xl border border-white/8 bg-black/20 p-5">
            <p className="text-[11px] uppercase tracking-[0.22em] text-neutral-500">Seu acesso</p>
            <p className="mt-3 text-lg font-black uppercase text-emerald-200">{getUserRole(currentUser) || '-'}</p>
          </div>
        </div>

        {feedback && (
          <div className={`mt-6 rounded-3xl border p-4 ${
            feedback.type === 'success'
              ? 'border-emerald-500/20 bg-emerald-500/10 text-emerald-100'
              : 'border-red-500/20 bg-red-500/10 text-red-100'
          }`}>
            <p className="text-sm font-semibold">{feedback.text}</p>
            {feedback.temporaryPassword && (
              <p className="mt-2 text-sm">
                Senha temporária {feedback.generatedPassword ? 'gerada' : 'definida'}: <span className="font-black">{feedback.temporaryPassword}</span>
              </p>
            )}
          </div>
        )}

        {error && (
          <div className="mt-6 rounded-3xl border border-red-500/20 bg-red-500/10 p-4 text-sm text-red-100">
            {error}
          </div>
        )}
      </section>

      <section className="overflow-hidden rounded-[2rem] border border-white/8 bg-[#0b1017]">
        <div className="overflow-x-auto">
          <table className="min-w-full">
            <thead className="border-b border-white/8 bg-black/20">
              <tr className="text-left text-[11px] font-black uppercase tracking-[0.22em] text-neutral-400">
                <th className="px-5 py-4">Empresa</th>
                <th className="px-5 py-4">Responsável</th>
                <th className="px-5 py-4">E-mail</th>
                <th className="px-5 py-4">Telefone</th>
                <th className="px-5 py-4">WhatsApp teste</th>
                <th className="px-5 py-4">Plano</th>
                <th className="px-5 py-4">Status</th>
                <th className="px-5 py-4">Contexto inicial</th>
                <th className="px-5 py-4">Criado em</th>
                <th className="px-5 py-4">Ações</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={10} className="px-5 py-12 text-center text-sm text-neutral-400">
                    Carregando solicitações...
                  </td>
                </tr>
              ) : requests.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-5 py-12 text-center text-sm text-neutral-400">
                    Nenhuma solicitação encontrada.
                  </td>
                </tr>
              ) : requests.map((request) => {
                const badge = statusBadge(request.status);
                const StatusIcon = badge.icon;
                const locked = request.status !== 'pending_activation';

                return (
                  <tr key={request.id} className="border-b border-white/6 align-top last:border-b-0">
                    <td className="px-5 py-5">
                      <div className="flex items-start gap-3">
                        <div className="mt-1 flex h-10 w-10 items-center justify-center rounded-2xl border border-white/8 bg-black/20">
                          <Building2 className="h-5 w-5 text-emerald-300" />
                        </div>
                        <div>
                          <p className="font-black text-white">{request.companyName}</p>
                          <p className="mt-1 text-xs text-neutral-500">{request.companySlug}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-5 py-5">
                      <div className="flex items-center gap-2 text-sm text-neutral-200">
                        <UserRound className="h-4 w-4 text-neutral-500" />
                        {request.contactName}
                      </div>
                    </td>
                    <td className="px-5 py-5">
                      <div className="flex items-center gap-2 text-sm text-neutral-200">
                        <Mail className="h-4 w-4 text-neutral-500" />
                        {request.contactEmail}
                      </div>
                    </td>
                    <td className="px-5 py-5">
                      <div className="flex items-center gap-2 text-sm text-neutral-300">
                        <Phone className="h-4 w-4 text-neutral-500" />
                        {request.contactPhone || '-'}
                      </div>
                    </td>
                    <td className="px-5 py-5">
                      <div className="flex items-center gap-2 text-sm text-neutral-300">
                        <MessageSquare className="h-4 w-4 text-neutral-500" />
                        {request.whatsappNumber || '-'}
                      </div>
                    </td>
                    <td className="px-5 py-5 text-sm font-semibold uppercase text-neutral-200">
                      {request.requestedPlan}
                    </td>
                    <td className="px-5 py-5">
                      <span className={`inline-flex items-center gap-2 rounded-full border px-3 py-2 text-xs font-black uppercase tracking-[0.18em] ${badge.className}`}>
                        <StatusIcon className="h-4 w-4" />
                        {badge.label}
                      </span>
                      {request.approvedAt && (
                        <p className="mt-2 text-xs text-neutral-500">
                          aprovado em {formatDateTime(request.approvedAt)}
                        </p>
                      )}
                      {request.status === 'approved' && (
                        <p className="mt-2 text-xs leading-5 text-neutral-400">
                          company criada • usuario inicial criado • bot: nao provisionado
                        </p>
                      )}
                      {request.rejectedAt && (
                        <p className="mt-2 text-xs text-neutral-500">
                          rejeitado em {formatDateTime(request.rejectedAt)}
                        </p>
                      )}
                    </td>
                    <td className="px-5 py-5 text-sm leading-6 text-neutral-300">
                      {buildInitialContext(request)}
                    </td>
                    <td className="px-5 py-5 text-sm text-neutral-300">
                      {formatDateTime(request.createdAt)}
                    </td>
                    <td className="px-5 py-5">
                      <div className="flex min-w-[14rem] flex-col gap-3">
                        <button
                          type="button"
                          disabled={locked}
                          onClick={() => {
                            setSelectedRequest(request);
                            setActiveModal('approve');
                            setApprovalForm(emptyApprovalForm);
                          }}
                          className={`inline-flex items-center justify-center gap-2 rounded-2xl border px-4 py-3 text-xs font-black uppercase tracking-[0.16em] transition ${
                            locked
                              ? 'cursor-not-allowed border-white/8 bg-white/5 text-neutral-600'
                              : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20'
                          }`}
                        >
                          <CheckCircle2 className="h-4 w-4" />
                          Aprovar
                        </button>
                        <button
                          type="button"
                          disabled={locked}
                          onClick={() => {
                            setSelectedRequest(request);
                            setActiveModal('reject');
                            setRejectionForm(emptyRejectionForm);
                          }}
                          className={`inline-flex items-center justify-center gap-2 rounded-2xl border px-4 py-3 text-xs font-black uppercase tracking-[0.16em] transition ${
                            locked
                              ? 'cursor-not-allowed border-white/8 bg-white/5 text-neutral-600'
                              : 'border-red-500/30 bg-red-500/10 text-red-200 hover:bg-red-500/20'
                          }`}
                        >
                          <Ban className="h-4 w-4" />
                          Rejeitar
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <ActionModal
        open={Boolean(selectedRequest) && activeModal === 'approve'}
        title={`Aprovar ${selectedRequest?.companyName || 'solicitacao'}`}
        description="A aprovacao cria a company e o usuario inicial, mas nao cria bot, container, cobranca nem provisionamento WhatsApp automaticamente."
        confirmLabel="Confirmar aprovacao"
        submitting={submittingApproval}
        onClose={closeApprovalModal}
        onSubmit={handleApprove}
      >
        <div className="rounded-2xl border border-emerald-500/15 bg-emerald-500/8 p-4 text-sm leading-6 text-neutral-200">
          Se você informar uma senha temporária manualmente, use pelo menos 8 caracteres. Se deixar em branco, o backend gera uma senha segura automaticamente.
        </div>

        <label className="block space-y-2">
          <span className="text-[11px] font-black uppercase tracking-[0.22em] text-neutral-400">Senha temporária opcional</span>
          <div className="relative">
            <KeyRound className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-500" />
            <input
              value={approvalForm.temporaryPassword}
              onChange={(event) => setApprovalForm((current) => ({ ...current, temporaryPassword: event.target.value }))}
              className="w-full rounded-2xl border border-white/10 bg-black/20 py-4 pl-11 pr-4 text-sm text-white outline-none transition focus:border-emerald-300/30"
              placeholder="Deixe em branco para gerar automaticamente"
            />
          </div>
        </label>

        <label className="block space-y-2">
          <span className="text-[11px] font-black uppercase tracking-[0.22em] text-neutral-400">Observações internas</span>
          <textarea
            value={approvalForm.reviewNotes}
            onChange={(event) => setApprovalForm((current) => ({ ...current, reviewNotes: event.target.value }))}
            className="min-h-28 w-full rounded-2xl border border-white/10 bg-black/20 px-4 py-4 text-sm text-white outline-none transition focus:border-emerald-300/30"
            placeholder="Ex.: liberar para validacao interna e enviar credenciais manualmente."
          />
        </label>

        {approvalError && (
          <div className="rounded-2xl border border-red-500/20 bg-red-500/10 p-4 text-sm text-red-100">
            {approvalError}
          </div>
        )}
      </ActionModal>

      <ActionModal
        open={Boolean(selectedRequest) && activeModal === 'reject'}
        title={`Rejeitar ${selectedRequest?.companyName || 'solicitacao'}`}
        description="A rejeição apenas encerra a solicitação e registra o motivo opcional. Nenhum recurso operacional será provisionado."
        confirmLabel="Confirmar rejeicao"
        confirmTone="red"
        submitting={submittingRejection}
        onClose={closeRejectionModal}
        onSubmit={handleReject}
      >
        <label className="block space-y-2">
          <span className="text-[11px] font-black uppercase tracking-[0.22em] text-neutral-400">Motivo opcional</span>
          <textarea
            value={rejectionForm.reason}
            onChange={(event) => setRejectionForm((current) => ({ ...current, reason: event.target.value }))}
            className="min-h-24 w-full rounded-2xl border border-white/10 bg-black/20 px-4 py-4 text-sm text-white outline-none transition focus:border-red-300/30"
            placeholder="Ex.: duplicado comercial, dados incompletos ou escopo fora da fase atual."
          />
        </label>

        <label className="block space-y-2">
          <span className="text-[11px] font-black uppercase tracking-[0.22em] text-neutral-400">Observação interna</span>
          <textarea
            value={rejectionForm.reviewNotes}
            onChange={(event) => setRejectionForm((current) => ({ ...current, reviewNotes: event.target.value }))}
            className="min-h-24 w-full rounded-2xl border border-white/10 bg-black/20 px-4 py-4 text-sm text-white outline-none transition focus:border-red-300/30"
            placeholder="Opcional. Se vazio, o motivo acima também será usado como nota de revisão."
          />
        </label>

        {rejectionError && (
          <div className="rounded-2xl border border-red-500/20 bg-red-500/10 p-4 text-sm text-red-100">
            {rejectionError}
          </div>
        )}
      </ActionModal>
    </div>
  );
}
