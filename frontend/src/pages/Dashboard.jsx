import { useEffect, useState } from 'react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Legend } from 'recharts';
import {
  Activity,
  AlertTriangle,
  Brain,
  Calendar,
  CheckCircle2,
  Clock3,
  KanbanSquare,
  ListFilter,
  MessageCircleMore,
  MessageSquare,
  Percent,
  RefreshCw,
  TrendingUp,
} from 'lucide-react';
import { API_URL, fetchWithAuth } from '../api';
import { useAuth } from '../auth/AuthContext';
import { getProfessionalColor, getProfessionalColorLegend } from '../utils/colorHelper';

const BOT_NOT_REGISTERED_STATES = new Set(['not_registered', 'not_configured']);

const appointmentStatusMeta = {
  scheduled: { label: 'Agendado', tone: 'bg-sky-500/10 text-sky-300 border-sky-500/20' },
  confirmed: { label: 'Confirmado', tone: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/20' },
  waiting: { label: 'Aguardando', tone: 'bg-amber-500/10 text-amber-300 border-amber-500/20' },
  calling: { label: 'Chamando', tone: 'bg-orange-500/10 text-orange-300 border-orange-500/20' },
  checked_in: { label: 'Check-in', tone: 'bg-cyan-500/10 text-cyan-300 border-cyan-500/20' },
  in_progress: { label: 'Em andamento', tone: 'bg-indigo-500/10 text-indigo-300 border-indigo-500/20' },
  cancelled: { label: 'Cancelado', tone: 'bg-rose-500/10 text-rose-300 border-rose-500/20' },
  completed: { label: 'Concluído', tone: 'bg-violet-500/10 text-violet-300 border-violet-500/20' },
  no_show: { label: 'Faltou', tone: 'bg-amber-500/10 text-amber-300 border-amber-500/20' },
};

const appointmentColumns = [
  { key: 'scheduled', title: 'Agendados', statuses: ['scheduled'] },
  { key: 'confirmed', title: 'Confirmados', statuses: ['confirmed'] },
  { key: 'attendance', title: 'Em atendimento', statuses: ['waiting', 'calling', 'checked_in', 'in_progress'] },
  { key: 'completed', title: 'Concluídos', statuses: ['completed'] },
];

const messageStatusMeta = {
  novo: { label: 'Novo', tone: 'bg-cyan-500/10 text-cyan-300 border-cyan-500/20', bucket: 'novo' },
  pending: { label: 'Pendente', tone: 'bg-cyan-500/10 text-cyan-300 border-cyan-500/20', bucket: 'novo' },
  em_andamento: { label: 'Em andamento', tone: 'bg-amber-500/10 text-amber-300 border-amber-500/20', bucket: 'em_andamento' },
  open: { label: 'Em aberto', tone: 'bg-amber-500/10 text-amber-300 border-amber-500/20', bucket: 'em_andamento' },
  completed: { label: 'Resolvido', tone: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/20', bucket: 'resolvido' },
  resolved: { label: 'Resolvido', tone: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/20', bucket: 'resolvido' },
  confirmed: { label: 'Convertido', tone: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/20', bucket: 'resolvido' },
  cancelled: { label: 'Cancelado', tone: 'bg-rose-500/10 text-rose-300 border-rose-500/20', bucket: 'arquivado' },
  archived: { label: 'Arquivado', tone: 'bg-neutral-500/10 text-neutral-300 border-neutral-500/20', bucket: 'arquivado' },
};

const messageColumns = [
  { key: 'novo', title: 'Novas' },
  { key: 'em_andamento', title: 'Em andamento' },
  { key: 'resolvido', title: 'Resolvidas' },
  { key: 'arquivado', title: 'Arquivadas' },
];

function formatDay(value) {
  if (!value) return '-';
  return new Date(value).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
}

function getLocalDateString() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function formatDateTime(value, fallbackTime = '') {
  if (!value && !fallbackTime) return '-';
  const parsedDate = value ? new Date(value) : null;

  let day = value;
  const raw = typeof value === 'string' ? value : '';
  const datePart = raw.includes('T') ? raw.slice(0, 10) : raw;
  if (/^\d{4}-\d{2}-\d{2}$/.test(datePart)) {
    const [year, month, date] = datePart.split('-');
    if (year && month && date) {
      day = `${date}/${month}`;
    }
  } else {
    day = parsedDate && !Number.isNaN(parsedDate.getTime())
      ? parsedDate.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })
      : value;
  }

  const time = fallbackTime ? String(fallbackTime).slice(0, 5) : (parsedDate ? parsedDate.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '');
  return `${day}${time ? ` às ${time}` : ''}`;
}

function getAppointmentMeta(status) {
  return appointmentStatusMeta[status] || { label: status || 'Sem status', tone: 'bg-neutral-500/10 text-neutral-300 border-neutral-500/20' };
}

function getLeadStatus(lead) {
  const latestRequest = Array.isArray(lead.requests) ? lead.requests[0] : null;
  const raw = String(latestRequest?.status || 'novo').toLowerCase();
  const normalized = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, '_');

  const meta = messageStatusMeta[normalized] || {
    label: latestRequest?.status || 'Novo',
    tone: 'bg-neutral-500/10 text-neutral-300 border-neutral-500/20',
    bucket: 'em_andamento',
  };

  return {
    ...meta,
    raw: latestRequest?.status || 'novo',
    flow: latestRequest?.tipo_fluxo || lead.tipo_fluxo || 'mensagem',
    protocol: latestRequest?.protocolo || lead.protocolo || null,
  };
}

function getLeadPreview(lead) {
  const latestRequest = Array.isArray(lead.requests) ? lead.requests[0] : null;
  const candidate = latestRequest?.historico_resumo || lead.historico_resumo || latestRequest?.detalhes || lead.detalhes;

  if (Array.isArray(candidate)) return candidate.filter(Boolean).slice(0, 1).join(' ');
  if (candidate && typeof candidate === 'object') return Object.values(candidate).filter(Boolean).slice(0, 1).join(' ');
  if (typeof candidate === 'string') return candidate;
  return 'Sem resumo recente disponível.';
}

function SegmentButton({ active, onClick, icon: Icon, children }) {
  return (
    <button
      onClick={onClick}
      className={`inline-flex items-center gap-2 px-3 py-2 rounded-lg border text-sm transition-colors ${
        active
          ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
          : 'bg-white/[0.03] text-neutral-400 border-[#262626] hover:text-white hover:bg-white/[0.06]'
      }`}
    >
      <Icon className="w-4 h-4" />
      {children}
    </button>
  );
}

function SectionHeader({ title, subtitle, count }) {
  return (
    <div className="flex items-end justify-between gap-4 mb-5">
      <div>
        <h2 className="text-lg font-semibold text-white">{title}</h2>
        <p className="text-sm text-neutral-500 mt-1">{subtitle}</p>
      </div>
      <span className="text-xs uppercase tracking-widest text-neutral-500">{count} itens</span>
    </div>
  );
}

function AppointmentCard({ appointment }) {
  const status = getAppointmentMeta(appointment.status);
  const profColor = getProfessionalColor(appointment.professional_id || appointment.professional_name);

  return (
    <article className="border border-[#262626] rounded-xl bg-white/[0.03] p-4 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-white truncate">{appointment.customer_name || 'Cliente sem nome'}</p>
          <p className="text-xs text-neutral-500 mt-1">{appointment.service_name}</p>
        </div>
        <span className={`px-2 py-1 rounded-md border text-[10px] font-black uppercase ${status.tone}`}>
          {status.label}
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
        <span className="flex items-center gap-2 text-neutral-400"><Clock3 className="w-4 h-4" /> {formatDateTime(appointment.appointment_date, appointment.appointment_time)}</span>
        <span className="flex items-center gap-2"><span className={`px-2.5 py-1 rounded-md border text-[10px] font-semibold uppercase ${profColor.bg} ${profColor.text} ${profColor.border}`}>{appointment.professional_name || 'Sem barbeiro'}</span></span>
      </div>

      <div className="flex items-center justify-between text-xs">
        <span className="text-neutral-500 truncate">{appointment.customer_phone || 'Sem telefone'}</span>
        <span className="font-mono text-white">R$ {Number(appointment.total_price || 0).toFixed(2)}</span>
      </div>
    </article>
  );
}

function LeadCard({ lead }) {
  const status = getLeadStatus(lead);
  const preview = getLeadPreview(lead);

  return (
    <article className="border border-[#262626] rounded-xl bg-white/[0.03] p-4 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-white truncate">{lead.nome || 'Contato sem nome'}</p>
          <p className="text-xs text-neutral-500 mt-1 truncate">{status.flow}</p>
        </div>
        <span className={`px-2 py-1 rounded-md border text-[10px] font-black uppercase ${status.tone}`}>
          {status.label}
        </span>
      </div>

      <p className="text-sm text-neutral-300 line-clamp-3 min-h-[3.75rem]">{preview}</p>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-neutral-400">
        <span className="flex items-center gap-2"><Clock3 className="w-4 h-4" /> {formatDateTime(lead.salvo_em)}</span>
        <span className="flex items-center gap-2"><MessageCircleMore className="w-4 h-4" /> {lead.telefone || 'Sem telefone'}</span>
      </div>

      <div className="text-xs text-neutral-500 truncate">
        {status.protocol ? `Protocolo ${status.protocol}` : 'Sem protocolo'}
      </div>
    </article>
  );
}

function AppointmentKanban({ appointments }) {
  const hiddenOverviewStatuses = ['cancelled', 'no_show'];
  const visibleOverviewAppointments = appointments.filter(
    (appointment) => !hiddenOverviewStatuses.includes(appointment.status)
  );

  const knownStatuses = appointmentColumns.flatMap(column => column.statuses);
  const unmappedAppointments = visibleOverviewAppointments.filter(item => !knownStatuses.includes(item.status));
  const columns = unmappedAppointments.length
    ? [...appointmentColumns, { key: 'unmapped', title: 'Sem coluna', statuses: [] }]
    : appointmentColumns;

  return (
    <div className="grid grid-cols-1 xl:grid-cols-4 gap-4">
      {columns.map(column => {
        const items = column.key === 'unmapped'
          ? unmappedAppointments
          : visibleOverviewAppointments.filter(item => column.statuses.includes(item.status));
        return (
          <section key={column.key} className="border border-[#262626] rounded-xl bg-black/20 p-4">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-sm font-semibold text-white">{column.title}</h3>
              <span className="text-xs text-neutral-500">{items.length}</span>
            </div>
            <div className="space-y-3">
              {items.length ? items.map(item => <AppointmentCard key={item.id} appointment={item} />) : (
                <div className="border border-dashed border-[#262626] rounded-xl px-4 py-8 text-center text-sm text-neutral-500">
                  Nada aqui agora.
                </div>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function LeadKanban({ leads }) {
  return (
    <div className="grid grid-cols-1 xl:grid-cols-4 gap-4">
      {messageColumns.map(column => {
        const items = leads.filter(item => getLeadStatus(item).bucket === column.key);
        return (
          <section key={column.key} className="border border-[#262626] rounded-xl bg-black/20 p-4">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-sm font-semibold text-white">{column.title}</h3>
              <span className="text-xs text-neutral-500">{items.length}</span>
            </div>
            <div className="space-y-3">
              {items.length ? items.map(item => <LeadCard key={item.id} lead={item} />) : (
                <div className="border border-dashed border-[#262626] rounded-xl px-4 py-8 text-center text-sm text-neutral-500">
                  Nada aqui agora.
                </div>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function OverviewList({ appointments, leads }) {
  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
      <section className="bg-[#0A0A0A] p-5 rounded-2xl border border-[#262626]">
        <SectionHeader
          title="Agendamentos Recentes"
          subtitle="Os mesmos itens da agenda, puxados para a Visão Geral."
          count={appointments.length}
        />
        <div className="space-y-3">
          {appointments.length ? appointments.map(item => <AppointmentCard key={item.id} appointment={item} />) : (
            <EmptyOperationalState
              title="Sem agendamentos"
              description="Ainda não existem agendamentos para esta empresa. Eles aparecerão aqui quando a operação começar ou quando a agenda for alimentada manualmente."
            />
          )}
        </div>
      </section>

      <section className="bg-[#0A0A0A] p-5 rounded-2xl border border-[#262626]">
        <SectionHeader
          title="Mensagens e Leads"
          subtitle="Contatos recentes com o estado atual do atendimento."
          count={leads.length}
        />
        <div className="space-y-3">
          {leads.length ? leads.map(item => <LeadCard key={item.id} lead={item} />) : (
            <EmptyOperationalState
              title="Sem mensagens e leads"
              description="Ainda não existem conversas registradas para esta empresa. Isso é esperado enquanto o bot ainda não foi ativado."
            />
          )}
        </div>
      </section>
    </div>
  );
}

function ProfessionalLegend({ professionals, queueStatus, todayQueue, selectedQueueDate, onQueueDateChange }) {
  if (!Array.isArray(professionals) || professionals.length === 0) {
    return null;
  }

  const openDatePicker = () => {
    const input = document.getElementById('queue-date-picker');
    if (input?.showPicker) input.showPicker();
    else input?.focus();
  };

  const legend = getProfessionalColorLegend(professionals);

  const queueStatusMeta = {
    scheduled: { label: 'Agendado', tone: 'bg-sky-500/10 text-sky-300 border-sky-500/20' },
    confirmed: { label: 'Confirmado', tone: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/20' },
    waiting: { label: 'Aguardando', tone: 'bg-cyan-500/10 text-cyan-300 border-cyan-500/20 animate-pulse' },
    calling: { label: 'Chamando', tone: 'bg-amber-500/10 text-amber-300 border-amber-500/20 animate-bounce' },
    in_progress: { label: 'Atendimento', tone: 'bg-pink-500/10 text-pink-300 border-pink-500/20' },
  };

  const queueProfessionalRows = Array.isArray(queueStatus?.professionals) ? queueStatus.professionals : [];
  const recommendedId = queueStatus?.recomendado_agora?.id || queueStatus?.da_vez_rodizio?.id || queueStatus?.da_vez?.id || null;

  const getOperationalSummary = (professional) => {
    const counts = professional?.counts || {};

    if ((counts.in_progress || 0) > 0 || professional?.has_in_progress) {
      return {
        label: 'Em atendimento',
        detail: counts.in_progress ? `${counts.in_progress} ativo${counts.in_progress > 1 ? 's' : ''}` : 'Ocupado agora',
        tone: 'bg-pink-500/10 text-pink-300 border-pink-500/20',
      };
    }

    if ((counts.calling || 0) > 0) {
      return {
        label: 'Chamando',
        detail: `${counts.calling} na chamada`,
        tone: 'bg-amber-500/10 text-amber-300 border-amber-500/20',
      };
    }

    if ((counts.waiting || 0) > 0) {
      return {
        label: 'Aguardando',
        detail: `${counts.waiting} em espera`,
        tone: 'bg-cyan-500/10 text-cyan-300 border-cyan-500/20',
      };
    }

    if ((professional?.weighted_load || 0) > 0 || (counts.scheduled || 0) > 0 || (counts.confirmed || 0) > 0) {
      const scheduledLoad = (counts.scheduled || 0) + (counts.confirmed || 0);
      return {
        label: 'Aguardando',
        detail: scheduledLoad > 0 ? `${scheduledLoad} na agenda` : 'Carga leve',
        tone: 'bg-sky-500/10 text-sky-300 border-sky-500/20',
      };
    }

    return {
      label: 'Livre',
      detail: 'Sem carga agora',
      tone: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/20',
    };
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-8">
      {/* 1. FILA REAL DE ATENDIMENTO CONTÁBIL DO DIA */}
      <section className="lg:col-span-2 bg-[#0A0A0A] p-6 rounded-3xl border border-[#262626] flex flex-col justify-between">
        <div>
          <div className="flex items-center justify-between mb-6">
            <div>
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
                Fila Real de Atendimento
              </h3>
              <p className="text-xs text-neutral-500 mt-0.5 font-normal">Acompanhamento de fluxo de solo em tempo real</p>
            </div>
            <div className="flex items-center gap-2">
              <input
                id="queue-date-picker"
                type="date"
                value={selectedQueueDate}
                onChange={(event) => {
                  const nextDate = event.target.value;
                  if (/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) {
                    onQueueDateChange(nextDate);
                  }
                }}
                className="bg-black/30 border border-[#262626] rounded-md px-2 py-1 text-xs text-white"
              />
              <button
                type="button"
                onClick={openDatePicker}
                className="text-[10px] font-bold uppercase tracking-wider text-emerald-400 bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/20 rounded-md px-2.5 py-1"
              >
                Escolher data
              </button>
            </div>
          </div>

          <div className="space-y-3">
            {Array.isArray(todayQueue) && todayQueue.length > 0 ? (
              todayQueue.slice(0, 5).map((item, idx) => {
                const statusMeta = queueStatusMeta[item.status] || { label: item.status, tone: 'bg-neutral-500/10 text-neutral-300 border-neutral-500/20' };
                const profColor = getProfessionalColor(item.professional_id || item.professional_name);
                const isWalkIn = item.origin === 'walk_in' || item.source === 'walk_in';
                
                return (
                  <div key={item.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 bg-white/[0.02] border border-[#262626] rounded-2xl hover:bg-white/[0.04] transition-all">
                    <div className="flex items-center gap-3">
                      <span className="text-xs font-black font-mono text-neutral-600 bg-black/40 w-6 h-6 rounded-lg flex items-center justify-center">
                        {idx + 1}
                      </span>
                      <div>
                        <div className="flex items-center gap-2">
                          <p className="text-sm font-semibold text-white">{item.customer_name || 'Cliente'}</p>
                          <span className={`text-[9px] font-black uppercase px-1.5 py-0.5 rounded ${
                            isWalkIn ? 'bg-cyan-500/10 text-cyan-300 border border-cyan-500/20' : 'bg-blue-500/10 text-blue-300 border border-blue-500/20'
                          }`}>
                            {isWalkIn ? 'Avulso' : 'Agendado'}
                          </span>
                        </div>
                        <p className="text-xs text-neutral-500 mt-0.5 font-normal">{item.service_name}</p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-4">
                      <div className="flex flex-col items-end">
                        <span className={`px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase ${profColor.bg} ${profColor.text} ${profColor.border}`}>
                          {item.professional_name || 'Sem barbeiro'}
                        </span>
                        <span className="text-[10px] text-neutral-500 mt-1 font-mono">
                          {isWalkIn ? `Chegada: ${String(item.appointment_time).slice(0, 5)}` : `Horário: ${String(item.appointment_time).slice(0, 5)}`}
                        </span>
                      </div>

                      <span className={`px-2.5 py-1 rounded-md border text-[9px] font-black uppercase tracking-wider ${statusMeta.tone}`}>
                        {statusMeta.label}
                      </span>
                    </div>
                  </div>
                );
              })
            ) : (
              <div className="border border-dashed border-[#262626] rounded-2xl py-10 text-center text-sm text-neutral-500">
                Nenhum cliente na fila de hoje até o momento.
              </div>
            )}
          </div>
        </div>

        {Array.isArray(todayQueue) && todayQueue.length > 5 && (
          <div className="text-center mt-4">
            <span className="text-xs text-neutral-500 font-medium">E mais {todayQueue.length - 5} clientes na fila...</span>
          </div>
        )}
      </section>

      {/* 2. LEGENDA & FILA TANTO FAZ */}
      <section className="bg-[#0A0A0A] p-6 rounded-3xl border border-[#262626] flex flex-col justify-between gap-6">
        <div>
          <h3 className="text-sm font-bold text-white mb-4">Equipe e Escala</h3>
          <div className="flex flex-wrap gap-2.5">
            {legend.map((item, idx) => (
              <div key={item.id || idx} className="flex items-center gap-2 bg-white/[0.02] border border-[#262626] px-3 py-2 rounded-xl">
                <div className={`w-2.5 h-2.5 rounded-full flex-shrink-0 ${item.color.bg.replace(/\/\d+/, '')} border ${item.color.border}`} />
                <span className="text-xs text-neutral-300 truncate font-semibold">{item.professional}</span>
              </div>
            ))}
          </div>
        </div>

        {queueStatus && (
          <div className="border-t border-[#262626] pt-5">
            <h4 className="text-xs text-white font-bold mb-3 flex items-center gap-2">
              <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-pulse" />
              Rodízio "Tanto faz"
            </h4>
            <div className="space-y-3">
              <div className="flex justify-between items-center text-xs">
                <span className="text-neutral-500 uppercase tracking-wider text-[10px] font-bold">Da vez no rodízio:</span>
                <span className="font-bold text-cyan-300 bg-cyan-500/10 px-2.5 py-1 rounded-lg">
                  {queueStatus.da_vez_rodizio?.name || queueStatus.da_vez?.name || '—'}
                </span>
              </div>
              <div className="flex justify-between items-center text-xs">
                <span className="text-neutral-500 uppercase tracking-wider text-[10px] font-bold">Recomendado agora:</span>
                <span className="font-bold text-emerald-300 bg-emerald-500/10 px-2.5 py-1 rounded-lg">
                  {queueStatus.recomendado_agora?.name || queueStatus.da_vez_rodizio?.name || queueStatus.da_vez?.name || '—'}
                </span>
              </div>
              <div className="flex justify-between items-center text-xs">
                <span className="text-neutral-500 uppercase tracking-wider text-[10px] font-bold">Já atendeu:</span>
                <span className="font-semibold text-white truncate max-w-[150px]">
                  {Array.isArray(queueStatus.ja_recebeu) && queueStatus.ja_recebeu.length > 0 
                    ? queueStatus.ja_recebeu.map(p => p.name).join(', ') 
                    : 'Ninguém'}
                </span>
              </div>
              <div className="flex justify-between items-center text-xs">
                <span className="text-neutral-500 uppercase tracking-wider text-[10px] font-bold">Aguardando:</span>
                <span className="font-semibold text-white truncate max-w-[150px]">
                  {Array.isArray(queueStatus.aguardando) && queueStatus.aguardando.length > 0 
                    ? queueStatus.aguardando.map(p => p.name).join(', ') 
                    : '—'}
                </span>
              </div>
            </div>

            {queueProfessionalRows.length > 0 && (
              <div className="mt-4 border-t border-[#262626] pt-4">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-neutral-500">Carga operacional</span>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-neutral-600">Peso</span>
                </div>
                <div className="space-y-2">
                  {queueProfessionalRows.map((professional) => {
                    const summary = getOperationalSummary(professional);
                    const profColor = getProfessionalColor(professional.id || professional.name);
                    const isRecommended = professional.id === recommendedId;

                    return (
                      <div
                        key={professional.id || professional.name}
                        className={`rounded-xl border px-3 py-2 transition-colors ${
                          isRecommended
                            ? 'border-emerald-500/30 bg-emerald-500/10'
                            : 'border-[#262626] bg-white/[0.02]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold uppercase ${profColor.bg} ${profColor.text} ${profColor.border}`}>
                                {professional.name}
                              </span>
                              {isRecommended && (
                                <span className="text-[9px] font-black uppercase tracking-wider text-emerald-300 bg-emerald-500/15 border border-emerald-500/25 px-1.5 py-0.5 rounded-md">
                                  Recomendado
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-neutral-500 mt-1">{summary.detail}</p>
                          </div>
                          <div className="text-right flex-shrink-0">
                            <div className="text-white font-black text-sm leading-none">{professional.weighted_load ?? 0}</div>
                            <div className="text-[9px] uppercase tracking-wider text-neutral-500 mt-1">Peso</div>
                          </div>
                        </div>
                        <div className="mt-2 flex items-center justify-between gap-2">
                          <span className={`px-2 py-0.5 rounded-md border text-[9px] font-black uppercase tracking-wider ${summary.tone}`}>
                            {summary.label}
                          </span>
                          <span className="text-[10px] text-neutral-500">
                            {(professional.active_appointments ?? 0) > 0 ? `${professional.active_appointments} item(ns)` : 'Sem itens'}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

function getBotPanelMeta(botStatus) {
  const connectionState = botStatus?.connectionState || 'disconnected';

  if (botStatus?.registered === false || BOT_NOT_REGISTERED_STATES.has(connectionState)) {
    return {
      label: 'BOT AINDA NÃO ATIVADO',
      detail: 'Sua empresa foi aprovada. A ativação do WhatsApp será feita manualmente na próxima etapa pelo time Nexus.',
      tone: 'text-sky-300',
      iconTone: 'bg-sky-500/15 text-sky-300',
    };
  }

  switch (connectionState) {
    case 'ready':
      return {
        label: 'CONECTADO',
        detail: 'Bot pronto para processar mensagens.',
        tone: 'text-emerald-400',
        iconTone: 'bg-emerald-500/20 text-emerald-400 animate-pulse',
      };
    case 'waiting_qr':
      return {
        label: 'AGUARDANDO QR',
        detail: 'É preciso escanear o QR Code no painel de conexão.',
        tone: 'text-amber-400',
        iconTone: 'bg-amber-500/20 text-amber-400 animate-pulse',
      };
    case 'recovering':
    case 'degraded':
      return {
        label: 'EM RECUPERAÇÃO',
        detail: 'O runtime reportou degradação ou tentativa de recuperação.',
        tone: 'text-sky-400',
        iconTone: 'bg-sky-500/20 text-sky-400 animate-pulse',
      };
    case 'auth_failure':
      return {
        label: 'FALHA DE AUTENTICAÇÃO',
        detail: 'A sessão do WhatsApp precisa ser refeita.',
        tone: 'text-rose-400',
        iconTone: 'bg-rose-500/20 text-rose-400',
      };
    case 'starting':
      return {
        label: 'INICIANDO',
        detail: 'O runtime do bot está subindo.',
        tone: 'text-cyan-400',
        iconTone: 'bg-cyan-500/20 text-cyan-400 animate-pulse',
      };
    default:
      return {
        label: 'DESCONECTADO',
        detail: 'O bot reportou desconexão no registry.',
        tone: 'text-red-400',
        iconTone: 'bg-red-500/20 text-red-400',
      };
  }
}

function EmptyOperationalState({ title, description }) {
  return (
    <div className="border border-dashed border-[#262626] rounded-2xl px-5 py-8 text-center text-sm bg-black/20">
      <p className="font-semibold text-white">{title}</p>
      <p className="text-neutral-500 mt-2 max-w-xl mx-auto">{description}</p>
    </div>
  );
}

export default function Dashboard() {
  const { user, companyId, isLoading, isInvalid, isAuthenticated } = useAuth();
  const [metrics, setMetrics] = useState([]);
  const [botStatus, setBotStatus] = useState({
    registered: false,
    connectionState: 'not_registered',
    readiness: 'not_configured',
    operationalStatus: 'not_configured',
    message: 'Bot ainda não ativado',
  });
  const [appointments, setAppointments] = useState([]);
  const [leads, setLeads] = useState([]);
  const [professionals, setProfessionals] = useState([]);
  const [queueStatus, setQueueStatus] = useState(null);
  const [todayQueue, setTodayQueue] = useState([]);
  const [selectedQueueDate, setSelectedQueueDate] = useState(getLocalDateString());
  const [overviewFilter, setOverviewFilter] = useState('all');
  const [viewMode, setViewMode] = useState('list');
  const companyDisplayName = user?.companyName || user?.company_name || user?.company?.name || null;

  const fetchMetrics = () => {
    fetchWithAuth(`${API_URL}/api/metrics`)
      .then(r => r.json())
      .then(d => setMetrics(Array.isArray(d) ? d.reverse() : []))
      .catch(e => console.error(e));
  };

  const fetchBotStatus = () => {
    fetchWithAuth(`${API_URL}/api/bot/status`)
      .then(r => r.json())
      .then(d => setBotStatus(d))
      .catch(e => console.error(e));
  };

  const fetchAppointments = () => {
    fetchWithAuth(`${API_URL}/api/appointments?limit=12`)
      .then(r => r.json())
      .then(d => setAppointments(Array.isArray(d.data) ? d.data : []))
      .catch(e => console.error(e));
  };

  const fetchLeads = () => {
    fetchWithAuth(`${API_URL}/api/leads?limit=12`)
      .then(r => r.json())
      .then(d => setLeads(Array.isArray(d.data) ? d.data : []))
      .catch(e => console.error(e));
  };

  const fetchProfessionals = () => {
    fetchWithAuth(`${API_URL}/api/professionals`)
      .then(r => r.json())
      .then(d => setProfessionals(Array.isArray(d) ? d : []))
      .catch(e => console.error(e));
  };

  const fetchQueueStatus = () => {
    fetchWithAuth(`${API_URL}/api/professionals/queue-status`)
      .then(r => r.json())
      .then(d => setQueueStatus(d))
      .catch(e => console.error(e));
  };

  const fetchTodayQueue = (targetDate = selectedQueueDate) => {
    fetchWithAuth(`${API_URL}/api/attendance-queue/today?date=${encodeURIComponent(targetDate)}`)
      .then(r => r.json())
      .then(d => setTodayQueue(Array.isArray(d) ? d : []))
      .catch(e => console.error(e));
  };

  useEffect(() => {
    if (!companyId) return undefined;

    fetchMetrics();
    fetchBotStatus();
    fetchAppointments();
    fetchLeads();
    fetchProfessionals();
    fetchQueueStatus();
    fetchTodayQueue(selectedQueueDate);

    const interval = setInterval(() => {
      fetchBotStatus();
      fetchQueueStatus();
      fetchTodayQueue(selectedQueueDate);
      fetchAppointments();
    }, 15000);

    return () => clearInterval(interval);
  }, [companyId, selectedQueueDate]);

  if (isLoading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center text-neutral-400">
        Carregando dashboard do tenant...
      </div>
    );
  }

  if (isInvalid || !isAuthenticated || !companyId) {
    return (
      <div className="space-y-6">
        <section className="rounded-[2rem] border border-red-500/15 bg-red-500/8 p-8">
          <p className="text-[11px] font-black uppercase tracking-[0.24em] text-red-200">Sessão inválida</p>
          <h1 className="mt-2 text-2xl font-black uppercase tracking-tight text-white">Dashboard indisponível</h1>
          <p className="mt-4 max-w-2xl text-sm leading-7 text-neutral-300">
            Sessão inválida ou expirada. Faça login novamente para carregar a visão geral do tenant autenticado.
          </p>
        </section>
      </div>
    );
  }

  const totalMsg = metrics.reduce((acc, curr) => acc + curr.total_mensagens, 0);
  const totalCorrect = metrics.reduce((acc, curr) => acc + curr.respostas_corretas, 0);
  const flowSuccess = metrics.reduce((acc, curr) => acc + curr.fluxos_concluidos, 0);
  const fallbacks = metrics.reduce((acc, curr) => acc + curr.fallbacks_acionados, 0);
  const totalIA = metrics.reduce((acc, curr) => acc + (curr.ia_requests || 0), 0);
  const iaRate = totalIA + fallbacks > 0 ? Math.round((totalIA / (totalIA + fallbacks)) * 100) : 0;

  const totalAppointments = appointments.length;
  const confirmedAppointments = appointments.filter(item => item.status === 'confirmed').length;
  const freshMessages = leads.filter(item => getLeadStatus(item).bucket === 'novo').length;
  const activeConversations = leads.filter(item => getLeadStatus(item).bucket === 'em_andamento').length;

  const statCards = [
    { title: 'Mensagens no Radar', value: totalMsg, note: `${freshMessages} novas agora`, icon: MessageSquare, color: 'text-blue-400', bg: 'bg-blue-400/10' },
    { title: 'Agendamentos na Tela', value: totalAppointments, note: `${confirmedAppointments} confirmados`, icon: Calendar, color: 'text-yellow-400', bg: 'bg-yellow-400/10' },
    { title: 'Respostas com Sucesso', value: totalCorrect, note: `${flowSuccess} fluxos concluídos`, icon: CheckCircle2, color: 'text-emerald-400', bg: 'bg-emerald-400/10' },
    { title: 'Conversas em Curso', value: activeConversations, note: `${fallbacks} fallbacks`, icon: TrendingUp, color: 'text-cyan-400', bg: 'bg-cyan-400/10' },
    { title: 'Respostas da IA', value: totalIA, note: `${iaRate}% de aderência`, icon: Brain, color: 'text-violet-400', bg: 'bg-violet-400/10' },
    { title: 'Fallbacks', value: fallbacks, note: `${Math.max(0, freshMessages - activeConversations)} pendências frias`, icon: AlertTriangle, color: 'text-orange-400', bg: 'bg-orange-400/10' },
  ];
  const botMeta = getBotPanelMeta(botStatus);
  const hasOperationalData = appointments.length > 0 || leads.length > 0 || professionals.length > 0;
  const hasMetricActivity = metrics.some((item) => (
    Number(item.total_mensagens || 0) > 0 ||
    Number(item.respostas_corretas || 0) > 0 ||
    Number(item.fluxos_concluidos || 0) > 0 ||
    Number(item.fallbacks_acionados || 0) > 0 ||
    Number(item.ia_requests || 0) > 0
  ));

  const renderOverviewContent = () => {
    if (overviewFilter === 'appointments') {
      return (
        <section className="bg-[#0A0A0A] p-5 rounded-2xl border border-[#262626]">
          <SectionHeader
            title="Painel de Agendamentos"
            subtitle="Leitura rápida da agenda dentro da Visão Geral."
            count={appointments.length}
          />
          {viewMode === 'kanban' ? <AppointmentKanban appointments={appointments} /> : (
            <div className="space-y-3">{appointments.map(item => <AppointmentCard key={item.id} appointment={item} />)}</div>
          )}
        </section>
      );
    }

    if (overviewFilter === 'messages') {
      return (
        <section className="bg-[#0A0A0A] p-5 rounded-2xl border border-[#262626]">
          <SectionHeader
            title="Painel de Mensagens"
            subtitle="Leads recentes com etapa atual visível."
            count={leads.length}
          />
          {viewMode === 'kanban' ? <LeadKanban leads={leads} /> : (
            <div className="space-y-3">{leads.map(item => <LeadCard key={item.id} lead={item} />)}</div>
          )}
        </section>
      );
    }

    if (viewMode === 'kanban') {
      return (
        <div className="space-y-6">
          <section className="bg-[#0A0A0A] p-5 rounded-2xl border border-[#262626]">
            <SectionHeader title="Agendamentos em Kanban" subtitle="A agenda organizada por etapa operacional." count={appointments.length} />
            <AppointmentKanban appointments={appointments} />
          </section>
          <section className="bg-[#0A0A0A] p-5 rounded-2xl border border-[#262626]">
            <SectionHeader title="Mensagens em Kanban" subtitle="Conversas distribuídas pelo estado atual." count={leads.length} />
            <LeadKanban leads={leads} />
          </section>
        </div>
      );
    }

    return <OverviewList appointments={appointments} leads={leads} />;
  };

  return (
    <div className="space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <header className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 border-b border-[#262626] pb-6">
        <div>
          <h1 className="text-3xl font-bold text-white">Visão Geral</h1>
          <p className="text-neutral-400 mt-1">Mensagens, agenda e operação no mesmo quadro de leitura.</p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            {companyDisplayName && (
              <span className="rounded-full border border-emerald-500/25 bg-emerald-500/10 px-4 py-2 text-[11px] font-black uppercase tracking-[0.2em] text-emerald-300">
                Empresa ativa: {companyDisplayName}
              </span>
            )}
            <span className="rounded-full border border-white/10 bg-white/[0.03] px-4 py-2 text-[11px] font-black uppercase tracking-[0.2em] text-neutral-300">
              Tenant {companyId}
            </span>
          </div>
          <p className="mt-3 max-w-3xl text-xs leading-6 text-neutral-500">
            Este dashboard usa a sessão tenant-aware do frontend. A filtragem final dos dados continua sendo responsabilidade do backend tenant-safe.
          </p>
        </div>

        <div className="bg-[#0A0A0A] p-4 rounded-2xl border border-[#262626] flex items-center gap-6">
          <div className="flex items-center gap-3 pr-6 border-r border-[#262626]">
            <div className={`p-2 rounded-full ${botMeta.iconTone}`}>
              <Activity className="w-5 h-5" />
            </div>
            <div>
              <p className="text-[10px] uppercase font-bold text-neutral-400 tracking-widest">Status do Bot</p>
              <p className={`text-sm font-bold ${botMeta.tone}`}>
                {botMeta.label}
              </p>
            </div>
          </div>

          <div className="text-right">
            <p className="text-xs font-bold uppercase tracking-widest text-neutral-500">
              {botStatus?.registered === false ? 'ativação pendente' : (botStatus?.botInstanceId || 'sem-instancia')}
            </p>
            <p className="text-xs text-neutral-400 mt-1">{botMeta.detail}</p>
            <p className="text-[10px] text-neutral-500 mt-2">
              Readiness: <span className="text-neutral-300">{botStatus?.readiness || 'not_configured'}</span>
            </p>
          </div>
        </div>
      </header>

      {(botStatus?.registered === false || !hasMetricActivity || !hasOperationalData) && (
        <section className="bg-[#0A0A0A] p-5 rounded-2xl border border-[#262626] space-y-4">
          {botStatus?.registered === false && (
            <EmptyOperationalState
              title="Bot ainda não ativado"
              description="Sua empresa foi aprovada e o acesso ao painel está liberado. A ativação do WhatsApp será feita manualmente pelo time Nexus, sem QR automático, sem provisioning e sem criação de container nesta fase."
            />
          )}
          {!hasMetricActivity && (
            <EmptyOperationalState
              title="Sem métricas operacionais por enquanto"
              description="Ainda não houve mensagens, fluxos, IA ou atendimento suficiente para gerar métricas. Os indicadores permanecem em zero até o início da operação."
            />
          )}
          {!hasOperationalData && (
            <EmptyOperationalState
              title="Empresa nova, operação ainda vazia"
              description="Ainda não existem agendamentos, profissionais ou leads para esta empresa. Você pode configurar equipe e catálogo em Configurações antes da ativação do bot."
            />
          )}
        </section>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {statCards.map((stat) => (
          <div key={stat.title} className="bg-[#0A0A0A] p-6 rounded-2xl border border-[#262626]">
            <div className="flex justify-between items-start gap-4">
              <div>
                <p className="text-sm font-medium text-neutral-400">{stat.title}</p>
                <h3 className="text-3xl font-bold mt-2 text-white">{stat.value}</h3>
                <p className="text-xs text-neutral-500 mt-3">{stat.note}</p>
              </div>
              <div className={`p-3 rounded-xl ${stat.bg}`}>
                <stat.icon className={`w-6 h-6 ${stat.color}`} />
              </div>
            </div>
          </div>
        ))}
      </div>

      <section className="bg-[#0A0A0A] p-5 rounded-2xl border border-[#262626]">
        <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-4 mb-6">
          <div>
            <h2 className="text-lg font-semibold text-white">Pulso Operacional</h2>
            <p className="text-sm text-neutral-500 mt-1">A mesma operação das outras abas, reunida aqui com leitura rápida.</p>
          </div>

          <div className="flex flex-col sm:flex-row gap-3">
            <div className="flex items-center gap-2">
              <SegmentButton active={overviewFilter === 'all'} onClick={() => setOverviewFilter('all')} icon={ListFilter}>Tudo</SegmentButton>
              <SegmentButton active={overviewFilter === 'appointments'} onClick={() => setOverviewFilter('appointments')} icon={Calendar}>Agendamentos</SegmentButton>
              <SegmentButton active={overviewFilter === 'messages'} onClick={() => setOverviewFilter('messages')} icon={MessageCircleMore}>Mensagens</SegmentButton>
            </div>
            <div className="flex items-center gap-2">
              <SegmentButton active={viewMode === 'list'} onClick={() => setViewMode('list')} icon={ListFilter}>Lista</SegmentButton>
              <SegmentButton active={viewMode === 'kanban'} onClick={() => setViewMode('kanban')} icon={KanbanSquare}>Kanban</SegmentButton>
            </div>
          </div>
        </div>

        {renderOverviewContent()}
      </section>

      <ProfessionalLegend
        professionals={professionals}
        queueStatus={queueStatus}
        todayQueue={todayQueue}
        selectedQueueDate={selectedQueueDate}
        onQueueDateChange={setSelectedQueueDate}
      />

      <div className="bg-[#0A0A0A] p-6 rounded-2xl border border-[#262626]">
        <div className="flex items-end justify-between gap-4 mb-6">
          <div>
            <h2 className="text-lg font-semibold text-white">Tráfego de Mensagens nos Últimos Dias</h2>
            <p className="text-sm text-neutral-500 mt-1">Ritmo do atendimento e pressão sobre IA e fallback.</p>
          </div>
          <div className="flex items-center gap-4 text-xs text-neutral-500">
            <span className="flex items-center gap-2"><Percent className="w-4 h-4" /> IA {iaRate}%</span>
            <span className="flex items-center gap-2"><TrendingUp className="w-4 h-4" /> Fluxos {flowSuccess}</span>
          </div>
        </div>

        <div className="h-72 w-full">
          {metrics.length > 0 ? (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={metrics}>
                <XAxis dataKey="date" stroke="#9ca3af" fontSize={12} tickFormatter={formatDay} />
                <YAxis stroke="#9ca3af" fontSize={12} />
                <Tooltip
                  cursor={{ fill: 'rgba(255,255,255,0.05)' }}
                  contentStyle={{ backgroundColor: '#1a1d24', border: '1px solid rgba(255,255,255,0.1)', borderRadius: '8px' }}
                />
                <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '16px' }} />
                <Bar dataKey="total_mensagens" name="Mensagens" fill="#10b981" radius={[4, 4, 0, 0]} />
                <Bar dataKey="ia_requests" name="Respostas IA" fill="#3b82f6" radius={[4, 4, 0, 0]} />
                <Bar dataKey="fallbacks_acionados" name="Fallbacks" fill="#f97316" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <div className="h-full flex items-center justify-center text-neutral-500">
              Nenhum dado registrado para exibir gráfico.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
