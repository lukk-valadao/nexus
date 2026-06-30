import { useEffect, useState, useCallback, memo, useMemo } from 'react';
import { Save, Smartphone, Building2, ListTree, MapPin, RefreshCw, AlertCircle, CheckCircle2, ChevronDown, ChevronRight, ChevronUp, MessageSquare, Brain, Shield, Zap, Sliders, Code, Key, Terminal, Settings2, Activity, Trash2, Download, PlusCircle, Monitor, UserPlus, Sparkles, UserCheck, Briefcase, Scissors, Users, Calendar, Clock, DollarSign, ArrowRight, Upload, Lock, ShieldCheck, ShoppingBag, Maximize2, X } from 'lucide-react';

import { API_URL, fetchWithAuth } from '../api';
import { useAuth } from '../auth/AuthContext';
import { canManageSettings, canManageUserPassword, canManageUserRecord, getUserRole, isSuperAdmin } from '../auth/roles';

const BOT_NOT_REGISTERED_STATES = new Set(['not_registered', 'not_configured']);

const DEFAULT_SETTINGS = {
  company: {
    empresa: {
      nome: '',
      dash_logo_url: '',
      newLogoBase64: '',
      formas_pagamento: [],
    },
    principal: {},
  },
  menu: {
    principal: [],
  },
  services: {
    lista: [],
  },
  intents: {},
  flows: {},
  triggers: {},
  ai: {
    enabled: false,
    provider_config: {},
  },
  messages: {
    greetings: {},
    flow_control: {},
    fallbacks: {},
    conversational: {
      saudacoes_triggers: [],
      despedidas_triggers: [],
      agradecimentos_triggers: [],
      confirmacoes_triggers: [],
      meta_triggers: [],
      quem_sou_eu: [],
      saudacao_respostas: [],
      despedida_respostas: [],
      agradecimento_respostas: [],
    },
    fim_fluxo: [''],
  },
  gallery: {
    cortes: [],
  },
};

function mergeSettingsDefaults(base, incoming) {
  if (Array.isArray(base)) {
    return Array.isArray(incoming) ? incoming : base;
  }

  if (base && typeof base === 'object') {
    const source = incoming && typeof incoming === 'object' && !Array.isArray(incoming) ? incoming : {};
    const result = { ...source };

    Object.keys(base).forEach((key) => {
      result[key] = mergeSettingsDefaults(base[key], source[key]);
    });

    return result;
  }

  return incoming !== undefined ? incoming : base;
}

const AI_TEMPLATES = {
  openrouter: {
    provider: "openrouter",
    apiUrl: "https://openrouter.ai/api/v1/chat/completions",
    apiKey: "sk-or-v1-...",
    model: "meta-llama/llama-3.1-8b-instruct"
  },
  openai: {
    provider: "openai",
    apiUrl: "https://api.openai.com/v1/chat/completions",
    apiKey: "sk-...",
    model: "gpt-4o-mini"
  }
};

function formatTimestamp(value) {
  if (!value) return 'n/d';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return 'n/d';
  return parsed.toLocaleString('pt-BR');
}

function getConnectionVisualState(botStatus, isQrExpired, timeSinceLastUpdate) {
  const connectionState = botStatus?.connectionState || 'disconnected';
  const isFallback = botStatus?.isFallback === true || botStatus?.source === 'global_fallback';

  if (botStatus?.registered === false || BOT_NOT_REGISTERED_STATES.has(connectionState)) {
    return {
      dot: 'bg-sky-400 shadow-[0_0_10px_#38bdf8]',
      text: 'text-sky-300',
      label: 'Bot ainda não ativado',
    };
  }

  if (isFallback) {
    return {
      dot: 'bg-sky-500 shadow-[0_0_10px_#0ea5e9]',
      text: 'text-sky-300',
      label: 'Observação administrativa',
    };
  }

  if (connectionState === 'ready') {
    return {
      dot: 'bg-emerald-500 shadow-[0_0_10px_#10b981] animate-pulse',
      text: 'text-emerald-400',
      label: 'Conectado',
    };
  }

  if (connectionState === 'waiting_qr') {
    if (isQrExpired) {
      return {
        dot: 'bg-rose-500 shadow-[0_0_10px_#f43f5e]',
        text: 'text-rose-400',
        label: 'QR expirado',
      };
    }

    if (timeSinceLastUpdate <= 5) {
      return {
        dot: 'bg-sky-400 shadow-[0_0_10px_#38bdf8] animate-pulse',
        text: 'text-sky-400',
        label: 'QR atualizado',
      };
    }

    return {
      dot: 'bg-amber-500 shadow-[0_0_10px_#f59e0b] animate-pulse',
      text: 'text-amber-400',
      label: 'Aguardando escaneamento...',
    };
  }

  if (connectionState === 'recovering' || connectionState === 'degraded') {
    return {
      dot: 'bg-sky-500 shadow-[0_0_10px_#0ea5e9] animate-pulse',
      text: 'text-sky-400',
      label: 'Em recuperação',
    };
  }

  if (connectionState === 'auth_failure') {
    return {
      dot: 'bg-rose-500 shadow-[0_0_10px_#f43f5e]',
      text: 'text-rose-400',
      label: 'Falha de autenticação',
    };
  }

  if (connectionState === 'starting') {
    return {
      dot: 'bg-cyan-500 shadow-[0_0_10px_#06b6d4] animate-pulse',
      text: 'text-cyan-400',
      label: 'Iniciando',
    };
  }

  return {
    dot: 'bg-red-500',
    text: 'text-red-400',
    label: 'Desconectado',
  };
}

// === COMPONENTES AUXILIARES (DEFINIDOS FORA PARA EVITAR REMOUNT) ===

const Modal = memo(({ title, show, onClose, onSave, children }) => {
   if (!show) return null;
   return (
     <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
       <div className="absolute inset-0 bg-black/80 backdrop-blur-md" onClick={onClose} />
        <div className="bg-[#0A0A0A] w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-[3rem] border border-[#262626] relative z-10 shadow-2xl duration-200">
         <header className="p-8 border-b border-[#262626] flex justify-between items-center sticky top-0 bg-[#0A0A0A]/80 backdrop-blur-xl z-20">
           <h3 className="text-xl font-black text-white uppercase tracking-tighter">{title}</h3>
           <button onClick={onClose} className="p-2 hover:bg-[#0A0A0A] rounded-full transition-all text-neutral-400 hover:text-white">✕</button>
         </header>
         <div className="p-8 space-y-6">
           {children}
         </div>
         <footer className="p-8 border-t border-[#262626] flex justify-end gap-3 sticky bottom-0 bg-[#0A0A0A]/80 backdrop-blur-xl z-20">
           <button onClick={onClose} className="px-6 py-2 rounded-xl text-sm font-bold text-neutral-400 hover:text-white transition-all">Cancelar</button>
           <button onClick={onSave} className="px-8 py-2 bg-emerald-500 text-white rounded-xl text-sm font-black uppercase tracking-widest hover:scale-105 transition-all">Salvar Alterações</button>
         </footer>
       </div>
     </div>
   );
 });


const SaveButton = memo(({ category, savingStatus, settings, draftSettings, onSave }) => {
   const status = savingStatus[category];
   const isDirty = JSON.stringify(settings?.[category]) !== JSON.stringify(draftSettings?.[category]);

   return (
     <button
       onClick={() => onSave(category)}
       disabled={!isDirty || status === 'saving'}
       className={`flex items-center gap-2 px-6 py-2.5 rounded-xl text-sm font-bold transition-all shadow-lg ${status === 'saved' ? 'bg-emerald-500 text-white' :
         status === 'error' ? 'bg-red-500 text-white' :
           isDirty ? 'bg-emerald-500 text-white hover:scale-105 active:scale-95' : 'bg-[#0A0A0A] text-neutral-400 cursor-not-allowed'
         }`}
     >
       {status === 'saving' ? <RefreshCw className="w-4 h-4 animate-spin" /> :
         status === 'saved' ? <CheckCircle2 className="w-4 h-4" /> :
           status === 'error' ? <AlertCircle className="w-4 h-4" /> : <Save className="w-4 h-4" />}
       {status === 'saving' ? 'Salvando...' :
         status === 'saved' ? 'Salvo com Sucesso!' :
           status === 'error' ? 'Erro ao Salvar' : 'Salvar Alterações'}
     </button>
   );
 });

const CustomSelect = memo(({ label, value, options, onChange, placeholder = "Selecione uma opção", icon: Icon }) => {
   const [isOpen, setIsOpen] = useState(false);
   const selectedOption = options.find(opt => opt.value === value);

   return (
     <div className="space-y-2 relative">
       {label && <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest px-1">{label}</label>}
       <button
         type="button"
         onClick={() => setIsOpen(!isOpen)}
         className="w-full bg-[#0A0A0A] border border-[#262626] rounded-2xl px-6 py-4 flex items-center justify-between hover:border-white/10 transition-all text-left group"
       >
         <div className="flex items-center gap-3">
           {Icon && <Icon className="w-4 h-4 text-neutral-400 group-hover:text-emerald-400 transition-colors" />}
           <span className={selectedOption ? "text-white text-sm" : "text-neutral-400 text-sm"}>
             {selectedOption ? selectedOption.label : placeholder}
           </span>
         </div>
         <ChevronDown className={`w-4 h-4 text-neutral-400 transition-transform duration-300 ${isOpen ? 'rotate-180' : ''}`} />
       </button>

        {isOpen && (
          <>
            {/* Overlay to close when clicking outside */}
            <div className="fixed inset-0 z-[110]" onClick={() => setIsOpen(false)} />
            {/* Align dropdown to the top‑right of the modal header (near "Novo Usuário" title) */}
            {/* Position dropdown aligned to the top‑right of the modal header (next to "Novo Usuário" title) */}
            <div className="absolute top-0 right-0 -mt-10 w-48 bg-[#121212] border border-white/10 rounded-2xl overflow-hidden z-[120] shadow-2xl animate-in fade-in slide-in-from-top-2 duration-200">
              <div className="max-h-60 overflow-y-auto custom-scrollbar">
                {options.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      onChange(opt.value);
                      setIsOpen(false);
                    }}
                    className={`w-full px-6 py-3 text-left text-xs font-bold transition-all hover:bg-emerald-500/10 flex items-center justify-between ${value === opt.value ? 'bg-emerald-500/20 text-emerald-400' : 'text-neutral-400 hover:text-white'}`}
                  >
                    {opt.label}
                    {value === opt.value && <CheckCircle2 className="w-3 h-3" />}
                  </button>
                ))}
                {options.length === 0 && (
                  <div className="px-6 py-4 text-center text-[10px] text-neutral-400 uppercase font-black italic">
                    Nenhuma opção disponível
                  </div>
                )}
              </div>
            </div>
          </>
        )}
     </div>
   );
 });


const KeywordEditor = memo(({ value, onChange, label, placeholder, icon: Icon, color = "primary" }) => {
   const [inputValue, setInputValue] = useState("");

   const addTag = () => {
     const tag = inputValue.trim().toLowerCase();
     if (tag && !value.includes(tag)) {
       onChange([...value, tag]);
       setInputValue("");
     }
   };

   const removeTag = (tagToRemove) => {
     onChange(value.filter(t => t !== tagToRemove));
   };

   return (
     <div className="space-y-4 bg-white/[0.02] p-8 rounded-[2.5rem] border border-[#262626] group hover:border-white/10 transition-all">
       <div className="flex items-center justify-between">
         <div className="flex items-center gap-3">
           <div className={`p-2.5 rounded-2xl bg-${color}-500/10 text-${color}-400 border border-${color}-500/20`}>
             {Icon && <Icon className="w-5 h-5" />}
           </div>
           <div>
             <h4 className="text-sm font-black text-white uppercase tracking-widest">{label}</h4>
             <p className="text-[10px] text-neutral-400 uppercase font-bold tracking-tight mt-0.5">{value.length} palavras mapeadas</p>
           </div>
         </div>
       </div>

       <div className="flex gap-2">
         <input
           type="text"
           value={inputValue}
           onChange={(e) => setInputValue(e.target.value)}
           onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addTag())}
           placeholder={placeholder || "Adicione uma palavra..."}
           className="flex-1 bg-[#0A0A0A] border border-[#262626] rounded-2xl px-5 py-3 text-sm text-white focus:outline-none focus:border-emerald-500/50"
         />
         <button
           onClick={addTag}
           className="p-3 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 rounded-2xl border border-emerald-500/20 transition-all"
         >
           <PlusCircle className="w-5 h-5" />
         </button>
       </div>

       <div className="flex flex-wrap gap-2 pt-2">
         {value.map((tag) => (
           <span
             key={tag}
             className={`flex items-center gap-2 px-3 py-1.5 rounded-full text-[10px] font-black uppercase tracking-widest bg-[#0A0A0A] border border-white/10 text-white/70 group-hover:border-${color}-500/20 transition-all`}
           >
             {tag}
             <button
               onClick={() => removeTag(tag)}
               className="hover:text-red-400 transition-colors"
             >
               ×
             </button>
           </span>
         ))}
         {value.length === 0 && (
           <span className="text-[10px] text-white/20 uppercase font-black italic">Nenhuma palavra adicionada</span>
         )}
       </div>
     </div>
   );
 });

const normalizeWhatsappDigits = (value = '') => String(value).replace(/\D/g, '');

const makeProfessionalId = (value = '') => String(value)
  .trim()
  .toLowerCase()
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9]+/g, '_')
  .replace(/^_+|_+$/g, '')
  .slice(0, 50);

const formatWhatsappInput = (value = '') => {
  const digits = normalizeWhatsappDigits(value).slice(0, 13);

  if (!digits) return '';
  if (digits.length <= 2) return `(${digits}`;
  if (digits.length <= 7) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  if (digits.length <= 11) return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
  return `+${digits.slice(0, 2)} (${digits.slice(2, 4)}) ${digits.slice(4, 9)}-${digits.slice(9)}`;
};


const ProfessionalModal = memo(({ show, onClose, onSave, editingItem, onDelete, form, setForm }) => {
   if (!show || !form) return null;

   return (
     <Modal
       title={editingItem ? "Editar Barbeiro" : "Novo Barbeiro"}
       show={show}
       onClose={onClose}
       onSave={() => onSave(form)}
     >
       <div className="space-y-8">
         <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
           <div className="space-y-2">
             <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest px-1">ID Único (Username)</label>
             <input
               type="text"
               value={form.id}
               disabled={!!editingItem}
               onChange={(e) => setForm({ ...form, id: e.target.value })}
               className="w-full bg-[#0A0A0A] border border-[#262626] rounded-2xl px-6 py-4 focus:outline-none focus:border-emerald-500/50 text-white text-sm"
               placeholder="ex: joao_silva"
             />
           </div>
           <div className="space-y-2">
             <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest px-1">Nome Completo</label>
             <input
               type="text"
               value={form.name}
               onChange={(e) => setForm({ ...form, name: e.target.value })}
               className="w-full bg-[#0A0A0A] border border-[#262626] rounded-2xl px-6 py-4 focus:outline-none focus:border-emerald-500/50 text-white text-sm"
               placeholder="ex: João Silva"
             />
           </div>
           <div className="space-y-2">
             <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest px-1">Cargo / Função</label>
             <select
               value={form.role}
               onChange={(e) => setForm({ ...form, role: e.target.value })}
               className="w-full bg-[#0A0A0A] border border-[#262626] rounded-2xl px-6 py-4 focus:outline-none focus:border-emerald-500/50 text-white text-sm appearance-none"
             >
               <option value="barbeiro">Barbeiro</option>
               <option value="cabeleireiro">Cabeleireiro</option>
               <option value="especialista">Especialista</option>
               <option value="master">Master Barber</option>
             </select>
           </div>
           <div className="space-y-2">
             <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest px-1">Telefone</label>
             <input
               type="text"
               value={form.phone || ''}
               onChange={(e) => {
                 const masked = formatWhatsappInput(e.target.value);
                 setForm({
                   ...form,
                   phone: masked,
                 });
               }}
               className="w-full bg-[#0A0A0A] border border-[#262626] rounded-2xl px-6 py-4 focus:outline-none focus:border-emerald-500/50 text-white text-sm"
               placeholder="(41) 3333-3333"
               inputMode="tel"
             />
             <p className="text-[10px] text-neutral-500 px-1">Número de contato do profissional.</p>
           </div>
           <div className="space-y-2">
             <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest px-1">WhatsApp</label>
             <input
               type="text"
               value={form.whatsapp_number || ''}
               onChange={(e) => {
                 const masked = formatWhatsappInput(e.target.value);
                 setForm({
                   ...form,
                   whatsapp_number: masked,
                 });
               }}
               className="w-full bg-[#0A0A0A] border border-[#262626] rounded-2xl px-6 py-4 focus:outline-none focus:border-emerald-500/50 text-white text-sm"
               placeholder="(41) 99999-9999"
               inputMode="tel"
             />
             <p className="text-[10px] text-neutral-500 px-1">Número usado para avisos automáticos de novos agendamentos.</p>
           </div>
           <div className="space-y-2">
             <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest px-1">Comissão Padrão - Serviços (%)</label>
             <input
               type="number"
               step="0.1"
               value={form.default_service_commission_percent ?? ''}
               onChange={(e) => {
                 const value = e.target.value;
                 setForm({
                   ...form,
                   default_service_commission_percent: value === '' ? undefined : Number(value),
                 });
               }}
               className="w-full bg-[#0A0A0A] border border-[#262626] rounded-2xl px-6 py-4 focus:outline-none focus:border-emerald-500/50 text-white text-sm"
               placeholder="50"
             />
             <p className="text-[10px] text-neutral-500 px-1">Valor em percentual aplicado por padrão aos serviços deste profissional.</p>
           </div>
           <div className="space-y-2">
             <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest px-1">Comissão Padrão - Produtos (%)</label>
             <input
               type="number"
               step="0.1"
               value={form.default_product_commission_percent ?? ''}
               onChange={(e) => {
                 const value = e.target.value;
                 setForm({
                   ...form,
                   default_product_commission_percent: value === '' ? undefined : Number(value),
                 });
               }}
               className="w-full bg-[#0A0A0A] border border-[#262626] rounded-2xl px-6 py-4 focus:outline-none focus:border-emerald-500/50 text-white text-sm"
               placeholder="10"
             />
             <p className="text-[10px] text-neutral-500 px-1">Valor em percentual aplicado por padrão aos produtos vendidos por este profissional.</p>
           </div>
           <div className="space-y-2">
             <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest px-1">Status de Serviço (Gerido em Usuários)</label>
             <div className="flex items-center gap-4 pt-2">
               <div
                 className={`flex items-center gap-2 px-6 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all cursor-not-allowed ${form.active ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/20' : 'bg-red-500/20 text-red-400 border border-red-500/20'}`}
                 title="Para ativar/inativar este profissional, gerencie o acesso dele na aba Usuários."
               >
                 {form.active ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
                 {form.active ? 'Ativo na Unidade' : 'Inativo / Folga'}
               </div>
               {editingItem && (
                 <button
                   type="button"
                   onClick={() => onDelete('prof', editingItem.id)}
                   className="p-3 bg-red-500/10 hover:bg-red-500/20 text-red-400 rounded-xl transition-all"
                 >
                   <Trash2 className="w-5 h-5" />
                 </button>
               )}
             </div>
           </div>
         </div>

         <div className="pt-8 border-t border-[#262626]">
           <div className="flex items-center justify-between gap-4 p-5 rounded-2xl bg-white/[0.03] border border-[#262626]">
             <div className="space-y-1">
               <p className="text-xs font-black text-white uppercase tracking-[0.2em]">Notificações de Agenda</p>
               <p className="text-sm text-neutral-400">Receber avisos automáticos quando novos agendamentos forem atribuídos a este barbeiro.</p>
             </div>
             <button
               type="button"
               onClick={() => setForm({ ...form, notify_new_appointments: !(form.notify_new_appointments !== false) })}
               className={`relative inline-flex h-8 w-14 items-center rounded-full border transition-all ${
                 form.notify_new_appointments !== false
                   ? 'bg-emerald-500/20 border-emerald-500/30'
                   : 'bg-white/5 border-[#262626]'
               }`}
             >
               <span
                 className={`inline-block h-6 w-6 transform rounded-full transition-transform ${
                   form.notify_new_appointments !== false
                     ? 'translate-x-7 bg-emerald-400'
                     : 'translate-x-1 bg-neutral-500'
                 }`}
               />
             </button>
           </div>
         </div>

         <div className="pt-8 border-t border-[#262626]">
           <KeywordEditor
             label="Especialidades"
             value={form.specialties || []}
             onChange={(val) => setForm({ ...form, specialties: val })}
             placeholder="Adicionar especialidade (ex: Degradê, Barba...)"
             icon={Sparkles}
             color="primary"
           />
         </div>

         <div className="pt-8 border-t border-[#262626]">
           <h4 className="text-xs font-black text-white uppercase tracking-[0.2em] mb-4 flex items-center gap-2">
             <Clock className="w-4 h-4 text-emerald-400" /> Grade de Horários (Disponibilidade)
           </h4>
           <p className="text-[10px] text-neutral-400 italic mb-6">Defina os intervalos onde este barbeiro está disponível para agendamentos.</p>
           <WorkingHoursEditor
             value={form.working_hours}
             onChange={(val) => setForm({ ...form, working_hours: val })}
           />
         </div>
       </div>
     </Modal>
   );
 });

const AddMemberModal = memo(({ show, onClose, users, onConfirm }) => {
  const [selectedUid, setSelectedUid] = useState('');

  useEffect(() => {
    if (!show) setSelectedUid('');
  }, [show]);

  if (!show) return null;

  return (
    <Modal
      title="Selecionar Novo Membro"
      show={show}
      onClose={onClose}
      onSave={selectedUid ? () => onConfirm(selectedUid) : null}
    >
      <div className="space-y-6 min-h-[200px]">
        <div className="space-y-3 p-6 bg-primary/5 rounded-3xl border border-primary/20">
          <label className="text-sm font-black text-primary uppercase tracking-widest px-1">Barbeiros na Base</label>
          <select
            value={selectedUid}
            onChange={(e) => setSelectedUid(e.target.value)}
            className="w-full bg-[#0A0A0A] border border-[#262626] rounded-2xl px-6 py-4 focus:outline-none focus:border-emerald-500/50 text-white text-sm appearance-none"
          >
            <option value="">Selecione um usuário...</option>
            {users.filter(u => !isSuperAdmin(u) && getUserRole(u) !== 'company_admin').map(u => (
              <option key={u.id} value={u.id} disabled={!!u.professional_id}>
                {u.name} ({u.cargo || 'Membro'}) {u.professional_id ? '- Já na equipe' : ''}
              </option>
            ))}
          </select>
          <p className="text-[10px] text-neutral-400 italic pt-2">Profissionais em tom mais claro já possuem perfil ativo na vitrine (foram adicionados automaticamente).</p>
        </div>
      </div>
    </Modal>
  );
});

const ServiceModal = memo(({ show, onClose, onSave, editingItem, form, setForm }) => {
  if (!show || !form) return null;

  return (
    <Modal
      title={editingItem ? "Editar Serviço" : "Novo Serviço"}
      show={show}
      onClose={onClose}
      onSave={() => onSave(form)}
    >
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="md:col-span-2 space-y-2">
          <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest px-1">Nome do Serviço Profissional</label>
          <input
            type="text"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            className="w-full bg-[#0A0A0A] border border-[#262626] rounded-2xl px-6 py-4 focus:outline-none focus:border-emerald-500/50 text-white text-sm"
            placeholder="ex: Corte de Cabelo (Degradê)"
          />
        </div>
        <div className="md:col-span-2 space-y-2">
          <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest px-1">Descrição</label>
          <textarea
            rows={2}
            value={form.description || ''}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            className="w-full bg-[#0A0A0A] border border-[#262626] rounded-2xl px-6 py-4 focus:outline-none focus:border-emerald-500/50 text-white text-sm"
            placeholder="Breve descrição do trabalho do barbeiro..."
          />
        </div>
        <div className="space-y-2">
          <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest px-1">Preço do Serviço (R$)</label>
          <div className="relative">
            <span className="absolute left-6 top-1/2 -translate-y-1/2 text-neutral-400 font-bold">R$</span>
            <input
              type="number"
              step="0.01"
              value={form.price ?? ''}
              onChange={(e) => {
                const val = e.target.value;
                if (val === '' || /^\d*\.?\d*$/.test(val)) {
                  setForm({ ...form, price: val })
                }
              }}
              className="w-full bg-[#0A0A0A] border border-[#262626] rounded-2xl pl-14 pr-6 py-4 focus:outline-none focus:border-emerald-500/50 text-white text-sm"
              placeholder="0.00"
            />
          </div>
        </div>
        <div className="space-y-2">
          <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest px-1">Comissão (% do serviço)</label>
          <div className="relative">
            <input
              type="number"
              step="0.1"
              value={form.commission_percent ?? ''}
              onChange={(e) => {
                const val = e.target.value;
                setForm({ ...form, commission_percent: val === '' ? undefined : Number(val) });
              }}
              className="w-full bg-[#0A0A0A] border border-[#262626] rounded-2xl px-6 py-4 focus:outline-none focus:border-emerald-500/50 text-white text-sm"
              placeholder="50"
            />
          </div>
        </div>
        <div className="space-y-2">
          <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest px-1">Duração Média (Minutos)</label>
          <div className="relative">
            <span className="absolute right-6 top-1/2 -translate-y-1/2 text-neutral-400 font-bold">min</span>
            <input
              type="number"
              value={form.duration_min ?? ''}
              onChange={(e) => {
                const val = e.target.value;
                setForm({ ...form, duration_min: val === '' ? '' : parseInt(val) })
              }}
              className="w-full bg-[#0A0A0A] border border-[#262626] rounded-2xl px-6 py-4 focus:outline-none focus:border-emerald-500/50 text-white text-sm"
              placeholder="30"
            />
          </div>
        </div>
        <div className="space-y-2">
          <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest px-1">Tipo de Serviço</label>
          <select
            value={form.category}
            onChange={(e) => setForm({ ...form, category: e.target.value })}
            className="w-full bg-[#0A0A0A] border border-[#262626] rounded-2xl px-6 py-4 focus:outline-none focus:border-emerald-500/50 text-white text-sm appearance-none"
          >
            <option value="serviço">Corte / Barba / Estética</option>
            <option value="combo">Combo / Pacote Especial</option>
          </select>
        </div>
        <div className="space-y-2">
          <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest px-1">Status Visível</label>
          <button
            type="button"
            onClick={() => setForm({ ...form, active: !form.active })}
            className={`w-full flex items-center justify-center gap-2 px-6 py-4 rounded-2xl text-[10px] font-black uppercase tracking-widest transition-all ${form.active ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/20' : 'bg-red-500/20 text-red-400 border border-red-500/20'}`}
          >
            {form.active ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
            {form.active ? 'Disponível no Menu do Bot' : 'Oculto para Clientes'}
          </button>
        </div>
      </div>
    </Modal>
  );
});

const ProductModal = memo(({ show, onClose, onSave, editingItem, form, setForm }) => {
  if (!show || !form) return null;

  return (
    <Modal
      title={editingItem ? "Editar Produto" : "Novo Produto para Venda"}
      show={show}
      onClose={onClose}
      onSave={() => onSave(form)}
    >
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="md:col-span-2 space-y-2">
          <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest px-1">Nome do Produto</label>
          <input
            type="text"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            className="w-full bg-[#0A0A0A] border border-[#262626] rounded-2xl px-6 py-4 focus:outline-none focus:border-emerald-500/50 text-white text-sm"
            placeholder="ex: Pomada Modeladora Efeito Matte"
          />
        </div>
        <div className="md:col-span-2 space-y-2">
          <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest px-1">Descrição do Produto</label>
          <textarea
            rows={2}
            value={form.description || ''}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            className="w-full bg-[#0A0A0A] border border-[#262626] rounded-2xl px-6 py-4 focus:outline-none focus:border-emerald-500/50 text-white text-sm"
            placeholder="Ex: Fragrância suave, fixação forte, ideal para penteados curtos."
          />
        </div>
        <div className="space-y-2">
          <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest px-1">Preço de Venda (R$)</label>
          <div className="relative">
            <span className="absolute left-6 top-1/2 -translate-y-1/2 text-neutral-400 font-bold">R$</span>
            <input
              type="number"
              step="0.01"
              value={form.price ?? ''}
              onChange={(e) => {
                const val = e.target.value;
                if (val === '' || /^\d*\.?\d*$/.test(val)) {
                  setForm({ ...form, price: val })
                }
              }}
              className="w-full bg-[#0A0A0A] border border-[#262626] rounded-2xl pl-14 pr-6 py-4 focus:outline-none focus:border-emerald-500/50 text-white text-sm"
              placeholder="0.00"
            />
          </div>
        </div>
        <div className="space-y-2">
          <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest px-1">Comissão (% do produto)</label>
          <input
            type="number"
            step="0.1"
            value={form.commission_percent ?? ''}
            onChange={(e) => {
              const val = e.target.value;
              setForm({ ...form, commission_percent: val === '' ? undefined : Number(val) });
            }}
            className="w-full bg-[#0A0A0A] border border-[#262626] rounded-2xl px-6 py-4 focus:outline-none focus:border-emerald-500/50 text-white text-sm"
            placeholder="10"
          />
        </div>
        <div className="space-y-2">
          <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest px-1">Quantidade em Estoque</label>
          <div className="relative">
            <span className="absolute right-6 top-1/2 -translate-y-1/2 text-neutral-400 font-bold">un</span>
            <input
              type="number"
              value={form.stock ?? ''}
              onChange={(e) => {
                const val = e.target.value;
                setForm({ ...form, stock: val === '' ? '' : parseInt(val) })
              }}
              className="w-full bg-[#0A0A0A] border border-[#262626] rounded-2xl px-6 py-4 focus:outline-none focus:border-emerald-500/50 text-white text-sm"
              placeholder="10"
            />
          </div>
        </div>
        <div className="md:col-span-2 grid grid-cols-2 gap-4 pt-4">
          <div className="space-y-2">
            <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest px-1">Status de Venda</label>
            <button
              type="button"
              onClick={() => setForm({ ...form, active: !form.active })}
              className={`w-full flex items-center justify-center gap-2 px-6 py-4 rounded-2xl text-[10px] font-black uppercase tracking-widest transition-all ${form.active ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/20' : 'bg-red-500/20 text-red-400 border border-red-500/20'}`}
            >
              {form.active ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
              {form.active ? 'Ativo' : 'Inativo'}
            </button>
          </div>
          <div className="space-y-2">
            <label className="text-[10px] font-black text-violet-400 uppercase tracking-widest px-1">Exibir no WhatsApp</label>
            <button
              type="button"
              onClick={() => setForm({ ...form, show_in_bot: !form.show_in_bot })}
              className={`w-full flex items-center justify-center gap-2 px-6 py-4 rounded-2xl text-[10px] font-black uppercase tracking-widest transition-all ${form.show_in_bot ? 'bg-violet-500/20 text-violet-400 border border-violet-500/20' : 'bg-[#0A0A0A] text-neutral-400 border border-white/10'}`}
            >
              {form.show_in_bot ? <Smartphone className="w-4 h-4" /> : <X className="w-4 h-4" />}
              {form.show_in_bot ? 'No Bot' : 'Oculto'}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
});

const UserModal = memo(({ show, onClose, onSave, editingItem, form, setForm, professionals }) => {
  if (!show || !form) return null;

  return (
    <Modal
      title={editingItem ? "Editar Usuário" : "Novo Usuário"}
      show={show}
      onClose={onClose}
      onSave={() => onSave(form)}
    >
      <div className="space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="space-y-2">
            <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest px-1">Nome</label>
            <input
              type="text"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="w-full bg-[#0A0A0A] border border-[#262626] rounded-2xl px-6 py-4 focus:outline-none focus:border-emerald-500/50 text-white text-sm"
              placeholder="Nome do usuário"
            />
          </div>
          <div className="space-y-2">
            <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest px-1">E-mail (Opcional)</label>
            <input
              type="email"
              value={form.email || ''}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              className="w-full bg-[#0A0A0A] border border-[#262626] rounded-2xl px-6 py-4 focus:outline-none focus:border-emerald-500/50 text-white text-sm"
              placeholder="email@empresa.com"
              autoComplete="off"
            />
          </div>
          {!editingItem && (
            <div className="space-y-2">
              <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest px-1">Senha Inicial</label>
              <input
                type="password"
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                className="w-full bg-[#0A0A0A] border border-[#262626] rounded-2xl px-6 py-4 focus:outline-none focus:border-emerald-500/50 text-white text-sm"
                placeholder="********"
                autoComplete="new-password"
              />
              <p className="text-[10px] text-neutral-500 px-1">A senha deve ter pelo menos 8 caracteres. Obrigatória para qualquer novo usuário, inclusive profissional.</p>
            </div>
          )}
          <CustomSelect
            label="Nível de Acesso"
            value={form.role}
            onChange={(val) => setForm({ ...form, role: val })}
            icon={Shield}
            options={[
              { value: 'superadmin', label: 'Superadmin (Dono)' },
              { value: 'manager', label: 'Admin (Gerente)' },
              { value: 'professional', label: 'Profissional' },
            ]}
          />
          <CustomSelect
            label="Vincular Profissional"
            value={form.professional_id || ''}
            onChange={(val) => setForm({ ...form, professional_id: val })}
            icon={Users}
            placeholder="Nenhum"
            options={[
              { value: '', label: 'Nenhum' },
              ...professionals.map(p => ({ value: p.id, label: p.name }))
            ]}
          />
          <div className="space-y-2">
            <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest px-1">Cargo / Função (Obrigatório)</label>
            <input
              type="text"
              value={form.cargo || ''}
              onChange={(e) => setForm({ ...form, cargo: e.target.value })}
              className="w-full bg-[#0A0A0A] border border-[#262626] rounded-2xl px-6 py-4 focus:outline-none focus:border-emerald-500/50 text-white text-sm"
              placeholder="ex: Barbeiro, Gerente, Manicure..."
            />
          </div>
          <div className="space-y-2">
            <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest px-1">Status</label>
            <div className="flex items-center gap-4 pt-2">
              <button
                type="button"
                onClick={() => setForm({ ...form, active: !form.active })}
                className={`flex items-center gap-2 px-6 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all ${form.active ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/20' : 'bg-red-500/20 text-red-400 border border-red-500/20'}`}
              >
                {form.active ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
                {form.active ? 'Acesso Ativo' : 'Acesso Bloqueado'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
});

const PasswordModal = memo(({ show, onClose, onSave, editingItem, form, setForm }) => {
  if (!show || !form) return null;

  return (
    <Modal
      title={`Alterar Senha: ${editingItem?.name}`}
      show={show}
      onClose={onClose}
      onSave={() => onSave()}
    >
      <div className="space-y-6">
        <div className="p-4 bg-amber-500/10 border border-amber-500/20 rounded-2xl flex gap-3">
          <AlertCircle className="w-5 h-5 text-amber-500 shrink-0" />
          <p className="text-[10px] text-amber-200/70 font-medium leading-relaxed uppercase tracking-wider">
            A nova senha deve ter pelo menos 8 caracteres. O usuário será desconectado se houver uma sessão ativa.
          </p>
        </div>
        <div className="space-y-4">
          <div className="space-y-2">
            <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest px-1">Nova Senha</label>
            <input
              type="password"
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              className="w-full bg-[#0A0A0A] border border-[#262626] rounded-2xl px-6 py-4 focus:outline-none focus:border-emerald-500/50 text-white text-sm"
              placeholder="********"
              autoComplete="off"
            />
          </div>
          <div className="space-y-2">
            <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest px-1">Confirmar Nova Senha</label>
            <input
              type="password"
              value={form.confirmPassword}
              onChange={(e) => setForm({ ...form, confirmPassword: e.target.value })}
              className="w-full bg-[#0A0A0A] border border-[#262626] rounded-2xl px-6 py-4 focus:outline-none focus:border-emerald-500/50 text-white text-sm"
              placeholder="********"
            />
          </div>
        </div>
      </div>
    </Modal>
  );
});

const WorkingHoursEditor = memo(({ value, onChange }) => {
   const days = [
     { id: 'seg', label: 'Segunda' }, { id: 'ter', label: 'Terça' }, { id: 'qua', label: 'Quarta' },
     { id: 'qui', label: 'Quinta' }, { id: 'sex', label: 'Sexta' }, { id: 'sab', label: 'Sábado' }, { id: 'dom', label: 'Domingo' }
   ];

   const addRange = (day) => {
     const current = value[day] || [];
     onChange({ ...value, [day]: [...current, "09:00-18:00"] });
   };

   const removeRange = (day, index) => {
     const current = [...(value[day] || [])];
     current.splice(index, 1);
     onChange({ ...value, [day]: current });
   };

   const updateRange = (day, index, newVal) => {
     const current = [...(value[day] || [])];
     current[index] = newVal;
     onChange({ ...value, [day]: current });
   };

   return (
     <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-6">
       {days.map(day => (
         <div key={day.id} className="bg-[#0A0A0A] p-4 rounded-2xl border border-[#262626] space-y-3">
           <div className="flex justify-between items-center">
             <span className="text-[10px] font-black uppercase tracking-widest text-neutral-400">{day.label}</span>
             <button onClick={() => addRange(day.id)} className="p-1 hover:text-emerald-400 transition-colors"><PlusCircle className="w-4 h-4" /></button>
           </div>
           <div className="space-y-2">
             {(value[day.id] || []).length === 0 ? (
               <p className="text-[9px] text-red-400/50 uppercase font-bold italic">Fechado / Folga</p>
             ) : (
               value[day.id].map((range, idx) => (
                 <div key={idx} className="flex items-center gap-2 group">
                   <input
                     type="text"
                     value={range}
                     onChange={(e) => updateRange(day.id, idx, e.target.value)}
                     className="bg-[#0A0A0A] border border-[#262626] rounded-lg px-2 py-1 text-[10px] text-white w-full focus:outline-none focus:border-emerald-500/30"
                     placeholder="09:00-18:00"
                   />
                   <button onClick={() => removeRange(day.id, idx)} className="text-white/20 hover:text-red-400 opacity-0 group-hover:opacity-100 transition-all">×</button>
                 </div>
               ))
             )}
           </div>
         </div>
       ))}
     </div>
   );
 });

const tabs = [
  { id: 'conexao', label: 'Conexão', icon: Smartphone },
  { id: 'perfil', label: 'Perfil Empresa', icon: Building2 },
  { id: 'gestao', label: 'Gestão Unidade', icon: Briefcase },
  { id: 'personalidade', label: 'Personalidade', icon: Sparkles },
  { id: 'localizacao', label: 'Localização', icon: MapPin },
  { id: 'menu', label: 'Menu Digital', icon: ListTree },
  { id: 'inteligencia', label: 'Evolução IA', icon: Zap },
  { id: 'ia', label: 'Inteligência Artificial', icon: Brain },
  { id: 'mensagens', label: 'Respostas', icon: MessageSquare },
];

const updateDraftHelper = (setDraftSettings, category, keyPath, value) => {
  setDraftSettings(prev => {
    const next = JSON.parse(JSON.stringify(prev || {}));
    const keys = keyPath.split('.');
    if (!next[category]) next[category] = {};
    let current = next[category];
    for (let i = 0; i < keys.length - 1; i++) {
      if (!current[keys[i]]) current[keys[i]] = {};
      current = current[keys[i]];
    }
    current[keys[keys.length - 1]] = value;
    return next;
  });
};

const getValue = (obj, path) => {
  if (!obj) return null;
  return path.split('.').reduce((acc, part) => acc && acc[part], obj);
};

const renderField = (category, keyPath, label, draftSettings, updateDraft, placeholder = "") => {
  const val = getValue(draftSettings[category], keyPath) || '';
  return (
    <div className="space-y-2">
      <label className="text-xs font-bold text-neutral-400 uppercase tracking-wider px-1">{label}</label>
      <input
        type="text"
        value={val}
        onChange={(e) => updateDraft(category, keyPath, e.target.value)}
        placeholder={placeholder}
        className="w-full bg-[#0d0f14]/50 border border-[#262626] rounded-2xl px-5 py-3 focus:outline-none focus:border-emerald-500/50 text-white text-sm"
      />
    </div>
  );
};

const renderTextArea = (category, keyPath, label, draftSettings, updateDraft, placeholder = "") => {
  const val = getValue(draftSettings[category], keyPath) || '';
  return (
    <div className="space-y-2">
      <label className="text-xs font-bold text-neutral-400 uppercase tracking-wider px-1">{label}</label>
      <textarea
        value={val}
        onChange={(e) => updateDraft(category, keyPath, e.target.value)}
        placeholder={placeholder}
        className="w-full bg-[#0d0f14]/50 border border-[#262626] rounded-2xl px-5 py-3 focus:outline-none focus:border-emerald-500/50 text-white text-sm min-h-[100px]"
      />
    </div>
  );
};

const EmptyCollectionState = memo(({ title, description }) => (
  <div className="glass-panel p-8 rounded-[2.5rem] border border-dashed border-[#262626] text-center space-y-3">
    <p className="text-white font-semibold">{title}</p>
    <p className="text-sm text-neutral-400 max-w-xl mx-auto">{description}</p>
  </div>
));


export default function Settings() {
  const { user: currentUser, companyId, isLoading: authLoading, isInvalid, isAuthenticated } = useAuth();
  const [settings, setSettings] = useState(null);
  const [draftSettings, setDraftSettings] = useState(null);
  const [activeTab, setActiveTab] = useState('conexao');

  // ESTADOS DO FEEDBACK LOOP (NOVO)
  const [fallbacks, setFallbacks] = useState([]);
  const [suggestions, setSuggestions] = useState([]);
  const [selectedFallbacks, setSelectedFallbacks] = useState([]);
  const [intelLoading, setIntelLoading] = useState(false);
  const [intelCounts, setIntelCounts] = useState({ pending: 0, resolved: 0 });

  // GESTÃO (NOVO)
  const [professionals, setProfessionals] = useState([]);
  const [dbServices, setDbServices] = useState([]);
  const [products, setProducts] = useState([]);
  const [users, setUsers] = useState([]);
  const [gestaoSubTab, setGestaoSubTab] = useState('equipe');
  const [isGestaoLoading, setIsGestaoLoading] = useState(false);

  // MODAIS E FORMULÁRIOS (NOVO - ESTADO NO PAI PARA ESTABILIDADE)
  const [showProfModal, setShowProfModal] = useState(false);
  const [showAddMemberModal, setShowAddMemberModal] = useState(false);
  const [showServiceModal, setShowServiceModal] = useState(false);
  const [showProductModal, setShowProductModal] = useState(false);
  const [showUserModal, setShowUserModal] = useState(false);
  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [editingItem, setEditingItem] = useState(null);
  const [profForm, setProfForm] = useState(null);
  const [serviceForm, setServiceForm] = useState(null);
  const [productForm, setProductForm] = useState(null);
  const [userForm, setUserForm] = useState(null);
  const [passwordForm, setPasswordForm] = useState({ password: '', confirmPassword: '' });

  const [savingStatus, setSavingStatus] = useState({}); // { 'category': 'saving' | 'saved' | 'error' }
  const [openAccordion, setOpenAccordion] = useState(null);
  const [jsonText, setJsonText] = useState('');
  const [jsonError, setJsonError] = useState(null);
  const [botStatus, setBotStatus] = useState(null);
  const [activeIntentKey, setActiveIntentKey] = useState(null);
  const [loading, setLoading] = useState(true);
  const [systemMessage, setSystemMessage] = useState(null);
  const [analysisContext, setAnalysisContext] = useState('');
  const [qrRefreshBusy, setQrRefreshBusy] = useState(false);

  // === ESTADOS E HOOKS PARA QR CODE AMPLIADO ===
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [timeSinceLastUpdate, setTimeSinceLastUpdate] = useState(0);
  const [lastQrSeenAt, setLastQrSeenAt] = useState(null);

  const openModal = useCallback(() => setIsModalOpen(true), []);
  const closeModal = useCallback(() => setIsModalOpen(false), []);
  const companyDisplayName = currentUser?.companyName
    || currentUser?.company_name
    || currentUser?.company?.name
    || settings?.company?.empresa?.nome
    || null;

  useEffect(() => {
    if (botStatus?.connectionState !== 'waiting_qr') {
      setTimeSinceLastUpdate(0);
      return;
    }

    const calcElapsed = () => {
      const timestamp = botStatus?.lastUpdate || botStatus?.lastHeartbeatAt;
      if (!timestamp) return 0;
      const elapsed = Math.floor((new Date() - new Date(timestamp)) / 1000);
      return elapsed > 0 ? elapsed : 0;
    };

    setTimeSinceLastUpdate(calcElapsed());

    const interval = setInterval(() => {
      setTimeSinceLastUpdate(calcElapsed());
    }, 1000);

    return () => clearInterval(interval);
  }, [botStatus?.lastUpdate, botStatus?.lastHeartbeatAt, botStatus?.connectionState]);

  useEffect(() => {
    if (botStatus?.connectionState === 'waiting_qr' && botStatus?.qrCode) {
      setLastQrSeenAt(Date.now());
    }
  }, [botStatus?.connectionState, botStatus?.qrCode]);

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        closeModal();
      }
    };
    if (isModalOpen) {
      window.addEventListener('keydown', handleKeyDown);
    }
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isModalOpen, closeModal]);

  // Frontend should expire by "last QR seen" instead of backend timestamp to avoid false expiration.
  const qrAgeSeconds = lastQrSeenAt ? Math.floor((Date.now() - lastQrSeenAt) / 1000) : 0;
  const isQrExpired = botStatus?.connectionState === 'waiting_qr' && (botStatus?.qrAvailable === false || qrAgeSeconds > 120);
  const connectionVisualState = getConnectionVisualState(botStatus, isQrExpired, timeSinceLastUpdate);
  const isBotNotRegistered = botStatus?.registered === false || BOT_NOT_REGISTERED_STATES.has(botStatus?.connectionState);
  const isGlobalFallback = botStatus?.isFallback === true || botStatus?.source === 'global_fallback';
  const requestedCompanyId = botStatus?.requestedCompanyId || currentUser?.companyId || currentUser?.company_id || companyId || null;
  const resolvedCompanyId = botStatus?.resolvedCompanyId || botStatus?.companyId || null;

  // Busca configurações do bot
  const fetchSettings = useCallback(() => {
    if (!companyId) {
      setLoading(false);
      return;
    }
    console.log("[SETTINGS] Fetching settings...");
    fetchWithAuth(`${API_URL}/api/settings`)
      .then(r => {
        console.log("[SETTINGS] API Response status:", r.status);
        return r.json();
      })
      .then(d => {
        console.log("[SETTINGS] Data loaded successfully. Keys:", Object.keys(d));
        const normalizedSettings = mergeSettingsDefaults(DEFAULT_SETTINGS, d || {});
        setSettings(normalizedSettings);
        setDraftSettings(JSON.parse(JSON.stringify(normalizedSettings)));

        if (normalizedSettings.ai?.provider_config) {
          setJsonText(JSON.stringify(normalizedSettings.ai.provider_config, null, 2));
        }

        setLoading(false);
      })
      .catch(e => {
        console.error("[SETTINGS] Fetch Error:", e);
        const fallbackSettings = mergeSettingsDefaults(DEFAULT_SETTINGS, {});
        setSettings(fallbackSettings);
        setDraftSettings(JSON.parse(JSON.stringify(fallbackSettings)));
        setLoading(false);
      });
  }, [companyId]);

  const fetchBotStatus = useCallback(() => {
    if (!companyId) {
      setBotStatus(null);
      return;
    }
    fetchWithAuth(`${API_URL}/api/bot/status`)
      .then(async (r) => {
        const data = await r.json();
        if (!r.ok) {
          throw new Error(data.error || 'Falha ao consultar status do bot');
        }
        return data;
      })
      .then(d => setBotStatus(d))
      .catch((e) => {
        console.error(e);
        setBotStatus({
          registered: false,
          connectionState: 'not_registered',
          readiness: 'not_configured',
          operationalStatus: 'not_configured',
          status: 'not_registered',
          qrAvailable: false,
          message: 'Bot ainda não ativado',
        });
      })
  }, [companyId]);

  const scheduleBotStatusRefresh = useCallback(() => {
    fetchBotStatus();
    window.setTimeout(fetchBotStatus, 1500);
    window.setTimeout(fetchBotStatus, 4000);
  }, [fetchBotStatus]);

  useEffect(() => {
    fetchBotStatus();
  }, [fetchBotStatus]);

  useEffect(() => {
    const botStatusInterval = setInterval(() => {
      fetchBotStatus();
    }, 5000);

    return () => {
      clearInterval(botStatusInterval);
    };
  }, [fetchBotStatus]);

  const botOrientation = useMemo(() => {
    if (isGlobalFallback) {
      return 'Exibindo uma instância global preferida apenas para observação administrativa. Este tenant não possui bot próprio registrado.';
    }

    switch (botStatus?.connectionState) {
      case 'ready':
        return 'O bot está conectado e respondendo pelo runtime tenant-aware atual.';
      case 'waiting_qr':
        return botStatus?.qrAvailable === false
          ? 'O runtime continua aguardando autenticação, mas o QR anterior expirou da memória. Gere um novo QR para continuar.'
          : 'Escaneie o QR Code abaixo para concluir a sessão do WhatsApp deste bot.';
      case 'recovering':
      case 'degraded':
        return 'O runtime está tentando se recuperar. Acompanhe o heartbeat e aguarde a estabilização.';
      case 'auth_failure':
        return 'A autenticação da sessão falhou. Refaça a sessão escaneando um novo QR assim que ele estiver disponível.';
      case 'starting':
        return 'O runtime está iniciando. O status deve evoluir automaticamente nos próximos instantes.';
      case 'not_registered':
        return 'Sua empresa foi aprovada, mas o bot ainda não foi ativado. A conexão do WhatsApp será configurada manualmente pelo time Nexus em uma próxima etapa.';
      case 'disconnected':
        return 'O bot reportou desconexão. Verifique a sessão do WhatsApp e o registry do tenant.';
      default:
        return botStatus?.registered === false
          ? 'Sua empresa foi aprovada, mas ainda não existe bot registrado para este tenant.'
          : 'Status do bot indisponível no momento.';
    }
  }, [botStatus, isGlobalFallback]);

  const handleRefreshQr = useCallback(async () => {
    if (isGlobalFallback) {
      setSystemMessage({ type: 'error', text: 'O fallback global é apenas observacional. Este tenant não pode renovar o QR de outra instância.' });
      return;
    }

    if (botStatus?.connectionState !== 'waiting_qr') {
      setSystemMessage({ type: 'error', text: 'O QR só pode ser renovado quando o bot estiver aguardando autenticação.' });
      return;
    }

    setQrRefreshBusy(true);

    try {
      const response = await fetchWithAuth(`${API_URL}/api/bot/qr/refresh`, {
        method: 'POST',
        body: JSON.stringify({
          companyId: resolvedCompanyId || currentUser?.companyId || currentUser?.company_id || companyId || null,
          botInstanceId: botStatus?.botInstanceId || null,
        }),
      });

      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload.error || 'Falha ao solicitar um novo QR.');
      }

      setSystemMessage({
        type: 'success',
        text: payload.available
          ? 'Novo QR solicitado com sucesso. Escaneie assim que ele aparecer.'
          : 'Solicitação enviada ao runtime. Aguarde alguns segundos para o próximo QR.',
      });
      scheduleBotStatusRefresh();
    } catch (error) {
      setSystemMessage({ type: 'error', text: error.message || 'Falha ao renovar QR.' });
    } finally {
      setQrRefreshBusy(false);
    }
  }, [botStatus, companyId, currentUser?.companyId, currentUser?.company_id, isGlobalFallback, resolvedCompanyId, scheduleBotStatusRefresh]);

  useEffect(() => {
    fetchSettings();
  }, [fetchSettings]);

  // BUSCA DADOS DE INTELIGÊNCIA (NOVO)
  useEffect(() => {
    if (companyId && activeTab === 'inteligencia') {
      fetchIntelligence();
    }
  }, [activeTab, companyId]);

  const fetchIntelligence = useCallback(async () => {
    setIntelLoading(true);
    try {
      const [fRes, sRes] = await Promise.all([
        fetchWithAuth(`${API_URL}/api/intelligence/fallbacks?resolved=false`),
        fetchWithAuth(`${API_URL}/api/intelligence/suggestions`)
      ]);

      if (fRes.ok) {
        const data = await fRes.json();
        setFallbacks(data.fallbacks);
        setIntelCounts(data.counts);
      }

      if (sRes.ok) {
        const data = await sRes.json();
        setSuggestions(data.suggestions);
      }
    } catch (e) {
      console.error('Erro ao buscar inteligência:', e);
    }
    setIntelLoading(false);
  }, []);

  const fetchProfessionals = useCallback(async () => {
    try {
      const res = await fetchWithAuth(`${API_URL}/api/professionals`);
      if (res.ok) setProfessionals(await res.json());
    } catch (e) { console.error('Erro ao buscar profissionais:', e); }
  }, []);

  const fetchServices = useCallback(async () => {
    try {
      const res = await fetchWithAuth(`${API_URL}/api/services`);
      if (res.ok) {
        const data = await res.json();
        setDbServices(data);
      }
    } catch (e) {
      console.error(e);
    }
  }, []);

  const fetchProducts = useCallback(async () => {
    try {
      const res = await fetchWithAuth(`${API_URL}/api/products`);
      if (res.ok) {
        const data = await res.json();
        setProducts(data);
      }
    } catch (e) {
      console.error(e);
    }
  }, []);

  const fetchUsers = useCallback(async () => {
    try {
      const res = await fetchWithAuth(`${API_URL}/api/users`);
      if (res.ok) setUsers(await res.json());
    } catch (e) { console.error('Erro ao buscar usuários:', e); }
  }, []);

  useEffect(() => {
    if (companyId && activeTab === 'gestao') {
      setIsGestaoLoading(true);
      Promise.all([fetchProfessionals(), fetchServices(), fetchProducts(), fetchUsers()]).finally(() => setIsGestaoLoading(false));
    }
  }, [activeTab, companyId, fetchProfessionals, fetchProducts, fetchServices, fetchUsers]);

  const handleAnalyzeFallbacks = useCallback(async () => {
    if (selectedFallbacks.length === 0) return;
    setIntelLoading(true);
    try {
      const res = await fetchWithAuth(`${API_URL}/api/intelligence/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fallback_ids: selectedFallbacks,
          custom_context: analysisContext
        })
      });
      if (res.ok) {
        setSystemMessage({ type: 'success', text: 'Análise concluída com sucesso!' });
        setSelectedFallbacks([]);
        fetchIntelligence();
      }
    } catch (e) {
      setSystemMessage({ type: 'error', text: 'Falha ao analisar fallbacks' });
    }
    setIntelLoading(false);
  }, [selectedFallbacks, analysisContext, fetchIntelligence]);

  const handleApplySuggestion = useCallback(async (id) => {
    try {
      const res = await fetchWithAuth(`${API_URL}/api/intelligence/apply/${id}`, { method: 'POST' });
      if (res.ok) {
        setSystemMessage({ type: 'success', text: 'Sugestão aplicada e bot atualizado!' });
        fetchIntelligence();
        fetchSettings();
      }
    } catch (e) {
      console.error(e);
    }
  }, [fetchIntelligence, fetchSettings]);

  const handleDismissSuggestion = useCallback(async (id) => {
    try {
      const res = await fetchWithAuth(`${API_URL}/api/intelligence/dismiss/${id}`, { method: 'POST' });
      if (res.ok) {
        fetchIntelligence();
      }
    } catch (e) {
      console.error(e);
    }
  }, [fetchIntelligence]);

  const handleSaveSection = useCallback(async (category) => {
    if (!companyId || isInvalid || !isAuthenticated) {
      setSystemMessage({ type: 'error', text: 'Sessão tenant-aware inválida. Faça login novamente antes de salvar configurações.' });
      return;
    }

    setSavingStatus(prev => ({ ...prev, [category]: 'saving' }));

    try {
      const keys = Object.keys(draftSettings[category]);
      const promises = keys.map(key => {
        const value = draftSettings[category][key];
        return fetchWithAuth(`${API_URL}/api/settings/${category}/${key}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ value })
        });
      });

      const results = await Promise.all(promises);
      if (results.every(res => res.ok)) {
        setSavingStatus(prev => ({ ...prev, [category]: 'saved' }));
        setSettings(JSON.parse(JSON.stringify(draftSettings)));
        setTimeout(() => setSavingStatus(prev => {
          const next = { ...prev };
          delete next[category];
          return next;
        }), 3000);
      } else {
        setSavingStatus(prev => ({ ...prev, [category]: 'error' }));
      }
    } catch (e) {
      console.error(e);
      setSavingStatus(prev => ({ ...prev, [category]: 'error' }));
    }
  }, [companyId, draftSettings, isAuthenticated, isInvalid]);

  // CRUD GESTÃO
  const handleOpenProfModal = useCallback((prof = null) => {
    setEditingItem(prof);
    setProfForm(prof ? JSON.parse(JSON.stringify(prof)) : {
      id: '', name: '', role: 'barbeiro', phone: '', whatsapp_number: '', notify_new_appointments: true, specialties: [], active: true,
      working_hours: {
        seg: ["09:00-12:00", "13:00-19:00"], ter: ["09:00-12:00", "13:00-19:00"],
        qua: ["09:00-12:00", "13:00-19:00"], qui: ["09:00-12:00", "13:00-19:00"],
        sex: ["09:00-12:00", "13:00-20:00"], sab: ["09:00-12:00", "13:00-18:00"], dom: []
      }
    });
    if (prof) {
      const cloned = JSON.parse(JSON.stringify(prof));
      setProfForm({
        ...cloned,
        phone: cloned.phone ? formatWhatsappInput(cloned.phone) : '',
        whatsapp_number: cloned.whatsapp_number
          ? formatWhatsappInput(cloned.whatsapp_number)
          : cloned.phone
            ? formatWhatsappInput(cloned.phone)
            : '',
        notify_new_appointments: cloned.notify_new_appointments ?? true,
      });
    }
    setShowProfModal(true);
  }, []);

  const handleCloseProfModal = useCallback(() => {
    setShowProfModal(false);
    setEditingItem(null);
    setProfForm(null);
  }, []);

  const handleAddMemberConfirm = useCallback(async (uid) => {
    setIsGestaoLoading(true);
    const u = users.find(user => user.id == uid);
    if (!u) {
      setIsGestaoLoading(false);
      return;
    }

    try {
      const suggestedId = u.email ? u.email.split('@')[0] : u.name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, '_');

      const newProf = {
        id: suggestedId,
        name: u.name,
        role: u.cargo || 'barbeiro',
        phone: '',
        whatsapp_number: '',
        notify_new_appointments: true,
        specialties: [],
        active: true,
        working_hours: {
          seg: ["09:00-12:00", "13:00-19:00"], ter: ["09:00-12:00", "13:00-19:00"],
          qua: ["09:00-12:00", "13:00-19:00"], qui: ["09:00-12:00", "13:00-19:00"],
          sex: ["09:00-12:00", "13:00-20:00"], sab: ["09:00-12:00", "13:00-18:00"], dom: []
        }
      };

      const res = await fetchWithAuth(`${API_URL}/api/professionals`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newProf)
      });

      if (res.ok) {
        const savedProf = await res.json();

        await fetchWithAuth(`${API_URL}/api/users/${u.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: u.name,
            email: u.email,
            role: getUserRole(u) === 'company_admin' ? 'professional' : u.role,
            active: u.active,
            professional_id: savedProf.id,
            cargo: u.cargo || 'barbeiro'
          })
        });

        setShowAddMemberModal(false);
        fetchProfessionals();
        fetchUsers();
        setSystemMessage({ type: 'success', text: 'Barbeiro adicionado à equipe!' });
      } else {
        const err = await res.json();
        setSystemMessage({ type: 'error', text: err.error || 'Falha ao salvar' });
      }
    } catch (e) {
      console.error(e);
      setSystemMessage({ type: 'error', text: 'Erro de conexão' });
    }
    setIsGestaoLoading(false);
  }, [users, fetchProfessionals, fetchUsers]);

  const handleSaveProfessional = useCallback(async () => {
    if (!profForm) return;
    if (!profForm.name) {
      setSystemMessage({ type: 'error', text: 'O nome do barbeiro é obrigatório.' });
      return;
    }

    const generatedId = makeProfessionalId(profForm.id || profForm.name);
    if (!generatedId && !editingItem) {
      setSystemMessage({ type: 'error', text: 'Informe um nome válido para gerar o ID do barbeiro.' });
      return;
    }

    const whatsappDigits = normalizeWhatsappDigits(profForm.whatsapp_number || profForm.phone || '');
    if ((profForm.whatsapp_number || profForm.phone) && (whatsappDigits.length < 10 || whatsappDigits.length > 15)) {
      setSystemMessage({ type: 'error', text: 'Informe um WhatsApp válido com DDD. Exemplo: (41) 99999-9999.' });
      return;
    }

    setIsGestaoLoading(true);
    try {
      const isEdit = !!editingItem;
      const url = isEdit ? `${API_URL}/api/professionals/${editingItem.id}` : `${API_URL}/api/professionals`;
      const method = isEdit ? 'PUT' : 'POST';
      const payload = {
        ...profForm,
        id: isEdit ? profForm.id : generatedId,
        phone: profForm.phone || '',
        whatsapp_number: normalizeWhatsappDigits(profForm.whatsapp_number || profForm.phone || ''),
        notify_new_appointments: profForm.notify_new_appointments ?? true,
      };

      const res = await fetchWithAuth(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (res.ok) {
        setShowProfModal(false);
        fetchProfessionals();
        setSystemMessage({ type: 'success', text: 'Perfil atualizado!' });
      } else {
        const err = await res.json();
        const detail = Array.isArray(err.details) && err.details.length
          ? `: ${err.details.map(item => `${item.field || 'campo'} ${item.message}`).join(', ')}`
          : '';
        setSystemMessage({ type: 'error', text: `${err.error || 'Falha ao salvar'}${detail}` });
      }
    } catch (e) {
      console.error(e);
      setSystemMessage({ type: 'error', text: 'Erro de conexão' });
    }
    setIsGestaoLoading(false);
  }, [profForm, editingItem, fetchProfessionals]);

  const handleOpenServiceModal = useCallback((service = null) => {
    setEditingItem(service);
    setServiceForm(service ? JSON.parse(JSON.stringify(service)) : {
      name: '', description: '', price: 0, duration_min: 30, category: 'serviço', commission_percent: undefined, active: true
    });
    setShowServiceModal(true);
  }, []);

  const handleCloseServiceModal = useCallback(() => {
    setShowServiceModal(false);
    setEditingItem(null);
    setServiceForm(null);
  }, []);

  const handleOpenProductModal = useCallback((product = null) => {
    setEditingItem(product);
    setProductForm(product ? JSON.parse(JSON.stringify(product)) : {
      name: '', description: '', price: 0, commission_percent: undefined, stock: 0, active: true, show_in_bot: false
    });
    setShowProductModal(true);
  }, []);

  const handleCloseProductModal = useCallback(() => {
    setShowProductModal(false);
    setEditingItem(null);
    setProductForm(null);
  }, []);

  const handleSaveProduct = useCallback(async () => {
    if (!productForm) return;
    setIsGestaoLoading(true);
    try {
      const isEdit = !!editingItem;
      const url = isEdit ? `${API_URL}/api/products/${editingItem.id}` : `${API_URL}/api/products`;
      const method = isEdit ? 'PUT' : 'POST';

      const payload = {
        name: productForm.name,
        description: productForm.description || '',
        price: productForm.price !== undefined && productForm.price !== '' ? Number(productForm.price) : 0,
        stock: productForm.stock !== undefined && productForm.stock !== '' ? Number(productForm.stock) : 0,
        commission_percent: productForm.commission_percent !== undefined && productForm.commission_percent !== '' && productForm.commission_percent !== null ? Number(productForm.commission_percent) : undefined,
        active: productForm.active !== false,
        show_in_bot: productForm.show_in_bot === true
      };

      const res = await fetchWithAuth(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (res.ok) {
        setShowProductModal(false);
        fetchProducts();
        setSystemMessage({ type: 'success', text: isEdit ? 'Produto atualizado!' : 'Produto adicionado!' });
      } else {
        const err = await res.json();
        setSystemMessage({ type: 'error', text: err.error || 'Falha ao salvar' });
      }
    } catch (e) {
      console.error(e);
      setSystemMessage({ type: 'error', text: 'Erro de conexão' });
    }
    setIsGestaoLoading(false);
  }, [productForm, editingItem, fetchProducts]);

  const handleToggleBotVisibility = useCallback(async (product) => {
    setIsGestaoLoading(true);
    try {
      const newVal = !product.show_in_bot;
      const payload = {
        name: product.name,
        description: product.description || '',
        price: product.price !== undefined && product.price !== '' ? Number(product.price) : 0,
        stock: product.stock !== undefined && product.stock !== '' ? Number(product.stock) : 0,
        commission_percent: product.commission_percent !== undefined && product.commission_percent !== '' && product.commission_percent !== null ? Number(product.commission_percent) : undefined,
        active: product.active !== false,
        show_in_bot: newVal
      };
      const res = await fetchWithAuth(`${API_URL}/api/products/${product.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (res.ok) {
        fetchProducts();
        setSystemMessage({ type: 'success', text: newVal ? 'Produto visível no Zap!' : 'Produto oculto no Zap' });
      }
    } catch (e) {
      console.error(e);
      setSystemMessage({ type: 'error', text: 'Erro ao alternar visibilidade' });
    }
    setIsGestaoLoading(false);
  }, [fetchProducts]);

  const handleSaveService = useCallback(async () => {
    if (!serviceForm) return;
    setIsGestaoLoading(true);
    try {
      const isEdit = !!editingItem;
      const url = isEdit ? `${API_URL}/api/services/${editingItem.id}` : `${API_URL}/api/services`;
      const method = isEdit ? 'PUT' : 'POST';

      const payload = {
        name: serviceForm.name,
        description: serviceForm.description || '',
        price: serviceForm.price !== undefined && serviceForm.price !== '' ? Number(serviceForm.price) : 0,
        duration_min: serviceForm.duration_min !== undefined && serviceForm.duration_min !== '' ? Number(serviceForm.duration_min) : 30,
        category: serviceForm.category || 'serviço',
        active: serviceForm.active !== false,
        commission_percent: serviceForm.commission_percent !== undefined && serviceForm.commission_percent !== '' && serviceForm.commission_percent !== null ? Number(serviceForm.commission_percent) : undefined,
      };

      const res = await fetchWithAuth(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (res.ok) {
        setShowServiceModal(false);
        fetchServices();
        setSystemMessage({ type: 'success', text: isEdit ? 'Serviço atualizado!' : 'Serviço adicionado!' });
      } else {
        const err = await res.json();
        setSystemMessage({ type: 'error', text: err.error || 'Falha ao salvar' });
      }
    } catch (e) {
      console.error(e);
      setSystemMessage({ type: 'error', text: 'Erro de conexão' });
    }
    setIsGestaoLoading(false);
  }, [serviceForm, editingItem, fetchServices]);

  const handleDeleteItem = useCallback(async (type, id) => {
    if (!window.confirm(`Tem certeza que deseja excluir este ${type === 'prof' ? 'barbeiro' : type === 'service' ? 'serviço' : type === 'product' ? 'produto' : 'usuário'}? Esta ação é irreversível.`)) return;

    setIsGestaoLoading(true);
    try {
      const url = `${API_URL}/api/${type === 'prof' ? 'professionals' : type === 'service' ? 'services' : type === 'product' ? 'products' : 'users'}/${id}`;
      const res = await fetchWithAuth(url, { method: 'DELETE' });
      if (res.ok) {
        if (type === 'prof') fetchProfessionals();
        else if (type === 'service') fetchServices();
        else if (type === 'product') fetchProducts();
        else fetchUsers();
        setSystemMessage({ type: 'success', text: 'Excluído com sucesso!' });
      } else {
        const data = await res.json();
        setSystemMessage({ type: 'error', text: data.error || 'Erro ao excluir item.' });
      }
    } catch (e) {
      console.error(e);
      setSystemMessage({ type: 'error', text: 'Erro de conexão com o servidor.' });
    }
    setIsGestaoLoading(false);
  }, [fetchProfessionals, fetchServices, fetchUsers]);

  // USUÁRIOS CRUD
  const handleOpenUserModal = useCallback((user = null) => {
    setEditingItem(user);
    setUserForm(user ? { ...user } : {
      name: '', email: '', password: '', role: 'manager', active: true, professional_id: '', cargo: ''
    });
    setShowUserModal(true);
  }, []);

  const handleSaveUser = useCallback(async () => {
    if (!userForm) return;

    if (!userForm.name) {
      setSystemMessage({ type: 'error', text: 'O campo Nome é obrigatório.' });
      return;
    }
    if (!userForm.role) {
      setSystemMessage({ type: 'error', text: 'O campo Nível de Acesso (Role) é obrigatório.' });
      return;
    }
    if (!editingItem) {
      if (!userForm.password || userForm.password.length < 8) {
        setSystemMessage({ type: 'error', text: 'O campo Senha é obrigatório para novos usuários e deve ter pelo menos 8 caracteres.' });
        return;
      }
    }
    if (!userForm.cargo) {
      setSystemMessage({ type: 'error', text: 'O campo Cargo/Função é obrigatório. Por favor, preencha-o.' });
      return;
    }

    setIsGestaoLoading(true);
    try {
      const isEdit = !!editingItem;
      const url = isEdit ? `${API_URL}/api/users/${editingItem.id}` : `${API_URL}/api/users`;
      const method = isEdit ? 'PUT' : 'POST';

      // Build a minimal, clean payload to avoid sending empty strings or extra fields
      const payload = {
        name: userForm.name,
        role: userForm.role,
        cargo: userForm.cargo,
        active: userForm.active !== false,
      };

      // optional fields
      if (userForm.email && userForm.email.trim()) payload.email = userForm.email.trim();
      if (!editingItem && userForm.password) payload.password = userForm.password;
      // only include professional_id when set (not empty string or 'Nenhum')
      if (userForm.professional_id) payload.professional_id = userForm.professional_id;
      // company_id is managed server-side normally; include only if meaningful
      if (userForm.company_id) payload.company_id = userForm.company_id;

      const res = await fetchWithAuth(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (res.ok) {
        await Promise.all([fetchUsers(), fetchProfessionals()]);
        setShowUserModal(false);
        setSystemMessage({ type: 'success', text: isEdit ? 'Usuário atualizado!' : 'Usuário criado!' });
      } else {
        const err = await res.json();
        setSystemMessage({ type: 'error', text: err.error || 'Falha ao salvar' });
      }
    } catch (e) {
      console.error(e);
      setSystemMessage({ type: 'error', text: 'Erro de conexão' });
    }
    setIsGestaoLoading(false);
  }, [userForm, editingItem, fetchUsers, fetchProfessionals]);

  const handleOpenPasswordModal = useCallback((item) => {
    if (!currentUser) return;

    if (!canManageUserPassword(currentUser, item)) {
      setSystemMessage({ type: 'error', text: `Você não tem permissão para alterar a senha de um ${item.role}.` });
      return;
    }

    setEditingItem(item);
    setPasswordForm({ password: '', confirmPassword: '' });
    setShowPasswordModal(true);
  }, [currentUser]);

  const handleSavePassword = useCallback(async () => {
    if (!passwordForm.password || passwordForm.password !== passwordForm.confirmPassword) {
      return setSystemMessage({ type: 'error', text: 'As senhas não coincidem.' });
    }
    if (passwordForm.password.length < 8) {
      return setSystemMessage({ type: 'error', text: 'A nova senha deve ter pelo menos 8 caracteres.' });
    }
    setIsGestaoLoading(true);
    try {
      const res = await fetchWithAuth(`${API_URL}/api/users/${editingItem.id}/password`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: passwordForm.password })
      });

      if (res.ok) {
        setShowPasswordModal(false);
        setSystemMessage({ type: 'success', text: 'Senha alterada com sucesso!' });
      } else {
        const err = await res.json();
        setSystemMessage({ type: 'error', text: err.error || 'Falha ao alterar senha' });
      }
    } catch (e) {
      console.error(e);
      setSystemMessage({ type: 'error', text: 'Erro de conexão' });
    }
    setIsGestaoLoading(false);
  }, [passwordForm, editingItem]);

  const updateDraft = useCallback((category, keyPath, value) => {
    updateDraftHelper(setDraftSettings, category, keyPath, value);
  }, []);

  if (authLoading || loading) return (
    <div className="flex items-center justify-center h-64">
      <div className="flex flex-col items-center gap-4">
        <RefreshCw className="w-8 h-8 text-primary animate-spin" />
        <p className="text-neutral-400 animate-pulse">{authLoading ? 'Validando sessão do tenant...' : 'Carregando configurações do tenant...'}</p>
      </div>
    </div>
  );

  if (isInvalid || !isAuthenticated || !companyId) return (
    <div className="space-y-6">
      <section className="rounded-[2rem] border border-red-500/15 bg-red-500/8 p-8">
        <p className="text-[11px] font-black uppercase tracking-[0.24em] text-red-200">Sessão inválida</p>
        <h1 className="mt-2 text-2xl font-black uppercase tracking-tight text-white">Configurações indisponíveis</h1>
        <p className="mt-4 max-w-2xl text-sm leading-7 text-neutral-300">
          Sessão inválida ou expirada. Faça login novamente para editar as configurações do tenant autenticado.
        </p>
      </section>
    </div>
  );




  return (
    <div className="space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <header className="flex flex-col gap-4 border-b border-[#262626] pb-6 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-3xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-white to-gray-400">Configurações do Sistema</h1>
          <p className="text-neutral-400 mt-1">Gerencie a identidade e automação do seu Nexus.</p>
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
            Esta tela usa a sessão tenant-aware do frontend. A autorização final e a persistência das configurações continuam protegidas pelo backend tenant-safe.
          </p>
        </div>
      </header>

      {/* Navegação por Abas */}
      <div className="flex gap-2 p-1 bg-[#0A0A0A] rounded-2xl w-fit border border-[#262626]">
        {tabs.map(tab => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`flex items-center gap-2 px-6 py-2.5 rounded-xl text-sm font-medium transition-all ${activeTab === tab.id
              ? 'bg-primary text-secondary shadow-lg shadow-primary/20'
              : 'text-neutral-400 hover:text-white hover:bg-[#0A0A0A]'
              }`}
          >
            <tab.icon className="w-4 h-4" />
            {tab.label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-8">

        {/* ABA: CONEXÃO (QR CODE) */}
        {activeTab === 'conexao' && (
          <>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
            <div className="glass-panel p-8 rounded-3xl border border-[#262626] space-y-6 flex flex-col items-center justify-center text-center">
              <div className="space-y-2">
                <h2 className="text-2xl font-bold text-white">Status da Conexão</h2>
                <div className="flex items-center justify-center gap-2">
                  <div className={`w-3 h-3 rounded-full ${connectionVisualState.dot}`} />
                  <span className={`uppercase text-xs font-bold tracking-widest ${connectionVisualState.text}`}>
                    {connectionVisualState.label}
                  </span>
                </div>
              </div>

              {botStatus?.connectionState === 'ready' && !isGlobalFallback && (
                <div className="space-y-4">
                  <div className="w-24 h-24 bg-emerald-500/10 rounded-full flex items-center justify-center border border-emerald-500/20 mx-auto">
                    <Smartphone className="w-10 h-10 text-emerald-400 shadow-[0_0_20px_rgba(16,185,129,0.2)]" />
                  </div>
                  <p className="text-emerald-400/80 text-sm font-medium">Bot Online e Operacional</p>
                  <p className="text-neutral-400 text-xs max-w-xs mx-auto">
                    Todas as mensagens recebidas no WhatsApp estão sendo processadas pela IA e pelos fluxos automáticos.
                  </p>
                </div>
              )}

              {isGlobalFallback && (
                <div className="w-full max-w-xl space-y-4 rounded-3xl border border-sky-500/20 bg-sky-500/10 p-6 text-left">
                  <div className="flex items-start gap-3">
                    <div className="mt-0.5 rounded-full bg-sky-500/15 p-2">
                      <AlertCircle className="w-5 h-5 text-sky-300" />
                    </div>
                    <div className="space-y-2">
                      <p className="text-sm font-semibold text-sky-100">
                        Exibindo instância global preferida para observação administrativa
                      </p>
                      <p className="text-sm text-neutral-300">
                        Este tenant não possui bot próprio registrado. O painel está mostrando uma instância tenant-aware resolvida apenas para acompanhamento operacional.
                      </p>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 gap-3 text-left md:grid-cols-2">
                    <div className="rounded-2xl border border-white/10 bg-[#0A0A0A] p-4">
                      <p className="text-[10px] font-black uppercase tracking-widest text-neutral-500">Tenant solicitado</p>
                      <p className="mt-2 text-sm text-white">{requestedCompanyId || 'n/d'}</p>
                    </div>
                    <div className="rounded-2xl border border-white/10 bg-[#0A0A0A] p-4">
                      <p className="text-[10px] font-black uppercase tracking-widest text-neutral-500">Tenant resolvido</p>
                      <p className="mt-2 text-sm text-white">{resolvedCompanyId || 'n/d'}</p>
                    </div>
                    <div className="rounded-2xl border border-white/10 bg-[#0A0A0A] p-4">
                      <p className="text-[10px] font-black uppercase tracking-widest text-neutral-500">Bot Instance resolvida</p>
                      <p className="mt-2 text-sm text-white">{botStatus?.botInstanceId || 'n/d'}</p>
                    </div>
                    <div className="rounded-2xl border border-white/10 bg-[#0A0A0A] p-4">
                      <p className="text-[10px] font-black uppercase tracking-widest text-neutral-500">Origem do status</p>
                      <p className="mt-2 text-sm text-white">{botStatus?.source || 'tenant_registry'}</p>
                    </div>
                  </div>
                </div>
              )}

              {botStatus?.connectionState === 'waiting_qr' && botStatus?.qrCode && !isGlobalFallback && (
                <div className="space-y-6 w-full flex flex-col items-center">
                  {isQrExpired ? (
                    /* QR CODE EXPIRADO */
                    <div className="relative w-full max-w-[360px] md:max-w-[460px] mx-auto">
                      <div className="qr-container bg-white p-5 rounded-2xl shadow-none mx-auto w-fit flex items-center justify-center select-none pointer-events-none">
                        <img 
                          src={botStatus.qrCode} 
                          alt="QR Code WhatsApp Expirado" 
                          className="qr-code-img filter blur-[8px] opacity-25"
                        />
                      </div>
                      <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-black/60 backdrop-blur-[2px] rounded-2xl border border-red-500/20">
                        <div className="bg-red-500/10 p-3 rounded-full border border-red-500/20 mb-2">
                          <AlertCircle className="w-10 h-10 text-red-500 animate-pulse" />
                        </div>
                        <p className="text-red-400 font-bold text-base">QR expirado</p>
                        <p className="text-neutral-300 text-xs mt-1 mb-4 max-w-[240px]">
                          O código QR não está mais válido. Gere um novo QR para continuar a autenticação deste tenant.
                        </p>
                        <button
                          onClick={handleRefreshQr}
                          disabled={qrRefreshBusy}
                          className={`mt-1 inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-xs font-black uppercase tracking-widest transition-all ${
                            qrRefreshBusy
                              ? 'bg-white/10 text-neutral-300 cursor-not-allowed'
                              : 'bg-red-500 text-white hover:scale-[1.02] active:scale-95'
                          }`}
                        >
                          <RefreshCw className={`w-4 h-4 ${qrRefreshBusy ? 'animate-spin' : ''}`} />
                          {qrRefreshBusy ? 'Gerando novo QR...' : 'QR expirado — gerar novo QR'}
                        </button>
                        <p className="text-[11px] text-neutral-300 max-w-[260px] mt-3">
                          O painel não reinicia containers legados. A renovação acontece no runtime tenant-aware autenticado.
                        </p>
                      </div>
                    </div>
                  ) : (
                    /* QR CODE ATIVO */
                    <>
                      <div className="qr-container bg-white p-[20px] rounded-2xl shadow-none mx-auto w-fit flex items-center justify-center border-0">
                        <img 
                          src={botStatus.qrCode} 
                          alt="QR Code WhatsApp" 
                          className="qr-code-img cursor-pointer transition-all hover:scale-[1.02]"
                          onClick={openModal}
                          title="Clique para ampliar"
                        />
                      </div>
                      
                      <div className="flex flex-col items-center gap-3">
                        <button
                          onClick={openModal}
                          className="flex items-center justify-center gap-2 px-6 py-3 rounded-xl text-sm font-semibold bg-primary text-secondary hover:bg-primaryHover hover:scale-[1.03] active:scale-95 transition-all shadow-lg shadow-primary/20 cursor-pointer"
                        >
                          <Maximize2 className="w-4 h-4" />
                          Abrir QR em tela cheia
                        </button>
                        
                        <div className="flex items-center gap-1.5 text-xs text-neutral-400 bg-[#0A0A0A] px-3.5 py-1.5 rounded-full border border-[#262626]">
                          <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-ping" />
                          <span>Expira em: <strong className="text-white">{botStatus?.qrRemainingSeconds ?? Math.max(0, 60 - timeSinceLastUpdate)}s</strong></span>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              )}

              {botStatus?.connectionState === 'waiting_qr' && !botStatus?.qrCode && !isGlobalFallback && (
                <div className="py-10 px-6 w-full max-w-[420px] mx-auto bg-[#0A0A0A] border border-[#262626] rounded-3xl text-center space-y-5">
                  <div className="w-16 h-16 mx-auto rounded-full bg-amber-500/10 border border-amber-500/20 flex items-center justify-center">
                    <AlertCircle className="w-8 h-8 text-amber-400" />
                  </div>
                  <div className="space-y-2">
                    <p className="text-white font-bold text-lg">QR expirado no runtime</p>
                    <p className="text-sm text-neutral-400">
                      O bot continua em <span className="text-white font-semibold">waiting_qr</span>, mas o QR anterior já expirou da memória. Solicite um novo código para este tenant.
                    </p>
                  </div>
                  <button
                    onClick={handleRefreshQr}
                    disabled={qrRefreshBusy}
                    className={`inline-flex items-center justify-center gap-2 px-5 py-3 rounded-2xl text-sm font-black uppercase tracking-widest transition-all ${
                      qrRefreshBusy
                        ? 'bg-white/10 text-neutral-300 cursor-not-allowed'
                        : 'bg-amber-500 text-black hover:scale-[1.02] active:scale-95'
                    }`}
                  >
                    <RefreshCw className={`w-4 h-4 ${qrRefreshBusy ? 'animate-spin' : ''}`} />
                    {qrRefreshBusy ? 'Solicitando novo QR...' : 'QR expirado — gerar novo QR'}
                  </button>
                  <p className="text-[11px] text-neutral-500">
                    Nenhum `docker start` é executado aqui. A solicitação é enviada apenas ao runtime interno do bot atual.
                  </p>
                </div>
              )}

              {botStatus?.connectionState !== 'ready' && botStatus?.connectionState !== 'waiting_qr' && !isGlobalFallback && (
                <div className="py-12 flex flex-col items-center gap-4">
                  <RefreshCw className={`w-12 h-12 text-white/10 ${botStatus?.connectionState === 'starting' || botStatus?.connectionState === 'recovering' ? 'animate-spin' : ''}`} />
                  <p className="text-neutral-300 max-w-xs">{botOrientation}</p>
                </div>
              )}
            </div>

            <div className="space-y-6">
              {isBotNotRegistered ? (
                <div className="glass-panel p-8 rounded-3xl border border-[#262626] space-y-4">
                  <h3 className="text-lg font-semibold text-white">Ativação operacional pendente</h3>
                  <div className="rounded-2xl border border-sky-500/20 bg-sky-500/10 p-5 space-y-3">
                    <p className="text-sky-200 font-semibold">Bot ainda não ativado</p>
                    <p className="text-sm text-neutral-300">
                      Sua empresa foi aprovada e o acesso ao painel já está disponível. A ativação do WhatsApp será feita manualmente pelo time Nexus na próxima etapa operacional.
                    </p>
                    <p className="text-xs text-neutral-400">
                      Nesta fase o painel não gera QR, não cria bot, não inicia container e não tenta usar runtime legado automaticamente.
                    </p>
                  </div>
                </div>
              ) : isGlobalFallback ? (
                <div className="glass-panel p-8 rounded-3xl border border-[#262626] space-y-4">
                  <h3 className="text-lg font-semibold text-white">Observação administrativa</h3>
                  <div className="rounded-2xl border border-sky-500/20 bg-sky-500/10 p-5 space-y-3">
                    <p className="text-sky-200 font-semibold">Bot não configurado para este tenant</p>
                    <p className="text-sm text-neutral-300">
                      O usuário atual pertence a um tenant sem bot próprio registrado. Por isso o painel exibe uma instância global preferida apenas para observação administrativa.
                    </p>
                    <p className="text-xs text-neutral-400">
                      Nenhum QR desta tela pertence ao tenant solicitado, nenhuma sessão pode ser renovada aqui e o painel não tenta iniciar nenhum runtime legado removido.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="glass-panel p-8 rounded-3xl border border-[#262626] space-y-4">
                  <h3 className="text-lg font-semibold text-white">Instruções de Conexão</h3>
                  <ul className="space-y-3 text-sm text-neutral-400">
                    <li className="flex gap-3">
                      <span className="flex-shrink-0 w-6 h-6 rounded-full bg-[#0A0A0A] flex items-center justify-center text-xs text-white">1</span>
                      Abra o WhatsApp no seu celular principal.
                    </li>
                    <li className="flex gap-3">
                      <span className="flex-shrink-0 w-6 h-6 rounded-full bg-[#0A0A0A] flex items-center justify-center text-xs text-white">2</span>
                      Toque em **Menu** ou **Configurações** e selecione **Aparelhos Conectados**.
                    </li>
                    <li className="flex gap-3">
                      <span className="flex-shrink-0 w-6 h-6 rounded-full bg-[#0A0A0A] flex items-center justify-center text-xs text-white">3</span>
                      Aponte a câmera do seu celular para este painel para escanear o QR Code.
                    </li>
                  </ul>
                </div>
              )}

              {/* DIAGNÓSTICO DO RUNTIME */}
              <div className="glass-panel p-8 rounded-3xl border border-[#262626] space-y-6">
                <div className="space-y-2">
                  <h3 className="text-lg font-semibold text-white">Diagnóstico do Runtime</h3>
                  <p className="text-sm text-neutral-400">
                    Esta área acompanha o Bot Registry tenant-aware. Nenhuma ação de `docker start` é disparada pelo painel.
                  </p>
                </div>

                {isGlobalFallback && (
                  <div className="rounded-2xl border border-sky-500/20 bg-sky-500/10 p-4 text-sm text-sky-100">
                    Exibindo instância global preferida para observação administrativa. Este tenant não possui bot próprio registrado.
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="bg-[#0A0A0A] border border-[#262626] rounded-2xl p-4">
                    <p className="text-[10px] font-black uppercase tracking-widest text-neutral-500">Tenant atual</p>
                    <p className="text-sm text-white mt-2">{requestedCompanyId || 'n/d'}</p>
                  </div>
                  <div className="bg-[#0A0A0A] border border-[#262626] rounded-2xl p-4">
                    <p className="text-[10px] font-black uppercase tracking-widest text-neutral-500">Tenant resolvido</p>
                    <p className="text-sm text-white mt-2">{resolvedCompanyId || 'n/d'}</p>
                  </div>
                  <div className="bg-[#0A0A0A] border border-[#262626] rounded-2xl p-4">
                    <p className="text-[10px] font-black uppercase tracking-widest text-neutral-500">Bot Instance</p>
                    <p className="text-sm text-white mt-2">{botStatus?.botInstanceId || 'ativação pendente'}</p>
                  </div>
                  <div className="bg-[#0A0A0A] border border-[#262626] rounded-2xl p-4">
                    <p className="text-[10px] font-black uppercase tracking-widest text-neutral-500">Origem do status</p>
                    <p className="text-sm text-white mt-2">{botStatus?.source || 'tenant_registry'}</p>
                  </div>
                  <div className="bg-[#0A0A0A] border border-[#262626] rounded-2xl p-4">
                    <p className="text-[10px] font-black uppercase tracking-widest text-neutral-500">Connection State</p>
                    <p className="text-sm text-white mt-2">{isBotNotRegistered ? 'not_configured' : (botStatus?.connectionState || 'desconhecido')}</p>
                  </div>
                  <div className="bg-[#0A0A0A] border border-[#262626] rounded-2xl p-4">
                    <p className="text-[10px] font-black uppercase tracking-widest text-neutral-500">Readiness</p>
                    <p className="text-sm text-white mt-2">{isBotNotRegistered ? 'not_ready' : (botStatus?.readiness || 'unavailable')}</p>
                  </div>
                  <div className="bg-[#0A0A0A] border border-[#262626] rounded-2xl p-4">
                    <p className="text-[10px] font-black uppercase tracking-widest text-neutral-500">Último heartbeat</p>
                    <p className="text-sm text-white mt-2">{formatTimestamp(botStatus?.lastHeartbeatAt)}</p>
                  </div>
                  <div className="bg-[#0A0A0A] border border-[#262626] rounded-2xl p-4">
                    <p className="text-[10px] font-black uppercase tracking-widest text-neutral-500">QR disponível</p>
                    <p className="text-sm text-white mt-2">{botStatus?.qrAvailable ? 'sim' : 'não'}</p>
                  </div>
                </div>

                <p className="text-[10px] text-neutral-400 leading-relaxed">
                  {isBotNotRegistered
                    ? 'Ausência de bot registrado não é falha de runtime. Isso apenas indica que a empresa ainda aguarda ativação operacional manual. O painel não tenta iniciar nenhum runtime legado removido.'
                    : isGlobalFallback
                      ? 'Fallback global é apenas observacional para superadmin. Tenants sem bot próprio não devem depender silenciosamente desta instância nem de qualquer runtime legado removido.'
                      : 'Se o estado estiver `waiting_qr` sem QR disponível, use a ação de gerar novo QR. Se estiver `auth_failure` ou `disconnected`, revise a sessão do WhatsApp e o registry do tenant. O painel não tenta iniciar nenhum runtime legado removido.'}
                </p>
              </div>
            </div>
          </div>

          {/* MODAL FULLSCREEN QR AMPLIAÇÃO */}
          {isModalOpen && botStatus?.qrCode && (
            <div 
              className="fixed inset-0 z-[200] flex flex-col items-center justify-center bg-black/85 backdrop-blur-md transition-all duration-300 animate-in fade-in"
              onClick={closeModal}
            >
              <div 
                className="relative p-6 max-w-lg w-full flex flex-col items-center justify-center space-y-6 animate-in zoom-in-95 duration-200"
                onClick={(e) => e.stopPropagation()}
              >
                {/* Botão Fechar no Canto Superior Direito */}
                <button 
                  onClick={closeModal}
                  className="absolute -top-12 right-4 md:right-0 p-2.5 rounded-full bg-white/10 hover:bg-white/20 text-white transition-all cursor-pointer"
                  title="Fechar"
                >
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>

                <div className="bg-white p-[20px] rounded-3xl shadow-2xl flex items-center justify-center border-0 select-none">
                  <img 
                    src={botStatus.qrCode} 
                    alt="QR Code WhatsApp Ampliado" 
                    className="w-[300px] h-[300px] sm:w-[400px] sm:h-[400px] md:w-[500px] md:h-[500px] max-w-[90vw] max-h-[90vw] aspect-square object-contain bg-white"
                    style={{ imageRendering: 'crisp-edges', MozImageRendering: 'crisp-edges', WebkitImageRendering: 'pixelated' }}
                  />
                </div>

                <div className="text-center space-y-1.5">
                  <p className="text-white font-semibold text-lg">QR Code Ampliado</p>
                  <p className="text-neutral-400 text-sm">Escaneie o QR Code acima a uma distância confortável.</p>
                </div>

                <button 
                  onClick={closeModal}
                  className="px-6 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-sm font-semibold transition-all cursor-pointer active:scale-95 shadow-md"
                >
                  Fechar
                </button>
              </div>
            </div>
          )}
        </>
      )}

        {/* ABA: PERFIL EMPRESA */}
        {activeTab === 'perfil' && draftSettings?.company?.empresa && (
          <div className="glass-panel p-8 rounded-3xl border border-[#262626] space-y-8 animate-in fade-in duration-500">
            <div className="flex justify-between items-end border-b border-[#262626] pb-6">
              <div>
                <h3 className="text-xl font-semibold text-white">Identidade Corporativa</h3>
                <p className="text-neutral-400 text-sm">Esses dados serão usados pelo bot para se apresentar aos clientes.</p>
              </div>
              <SaveButton category="company" savingStatus={savingStatus} settings={settings} draftSettings={draftSettings} onSave={handleSaveSection} />
            </div>
            <div className="flex flex-col md:flex-row gap-8 items-start">
              {/* UPLOAD DE LOGO */}
              <div className="w-full md:w-48 space-y-3">
                <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest px-1">Logo do Dashboard</label>
                <div className="relative group aspect-square rounded-2xl overflow-hidden bg-[#0A0A0A] border border-white/10 hover:border-primary/50 transition-all">
                  <img
                    src={draftSettings.company.empresa.newLogoBase64 || (draftSettings.company.empresa.dash_logo_url ? `${API_URL.replace('/api', '')}${draftSettings.company.empresa.dash_logo_url}` : "/logo-full.png")}
                    className="w-full h-full object-contain p-4"
                    alt="Logo"
                  />
                  <label className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 flex flex-col items-center justify-center cursor-pointer transition-opacity text-white text-[10px] font-bold uppercase tracking-tighter gap-1">
                    <Upload size={20} />
                    Alterar Logo
                    <input
                      type="file"
                      className="hidden"
                      accept="image/*"
                      onChange={(e) => {
                        const file = e.target.files[0];
                        if (file) {
                          const reader = new FileReader();
                          reader.onloadend = () => {
                            updateDraft('company', 'empresa.newLogoBase64', reader.result);
                          };
                          reader.readAsDataURL(file);
                        }
                      }}
                    />
                  </label>
                </div>
                <p className="text-[9px] text-neutral-400 text-center italic">SVG ou PNG transparente recomendado (Máx 500kb)</p>
              </div>

              <div className="flex-1 grid grid-cols-1 md:grid-cols-2 gap-6 w-full">
                {renderField('company', 'empresa.nome', 'Nome da Empresa', draftSettings, updateDraft)}
                {renderField('company', 'empresa.telefone_atendimento', 'Telefone de Atendimento', draftSettings, updateDraft, 'Ex: 5541999999999')}
                {renderField('company', 'empresa.segmento', 'Segmento de Atuação', draftSettings, updateDraft)}
                {renderField('company', 'empresa.site', 'Site Oficial', draftSettings, updateDraft)}
                {renderField('company', 'empresa.email', 'E-mail de Contato', draftSettings, updateDraft)}
                {renderField('company', 'empresa.tempo_resposta', 'Tempo de Resposta', draftSettings, updateDraft)}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
              {renderField('company', 'empresa.instagram', 'Instagram (@usuario)', draftSettings, updateDraft)}

              {renderField('company', 'empresa.linkedin', 'LinkedIn', draftSettings, updateDraft)}
              {renderField('company', 'empresa.github', 'GitHub', draftSettings, updateDraft)}

              <div className="md:col-span-2 lg:col-span-3 space-y-2">
                <label className="text-xs font-bold text-neutral-400 uppercase tracking-wider px-1">Formas de Pagamento (Separadas por vírgula)</label>
                <input
                  type="text"
                  value={Array.isArray(draftSettings.company.empresa.formas_pagamento) ? draftSettings.company.empresa.formas_pagamento.join(', ') : draftSettings.company.empresa.formas_pagamento || ''}
                  onChange={(e) => updateDraft('company', 'empresa.formas_pagamento', e.target.value.split(',').map(s => s.trim()))}
                  placeholder="Pix, Cartão, Boleto..."
                  className="w-full bg-[#0A0A0A] border border-[#262626] rounded-2xl px-4 py-3 focus:outline-none focus:border-emerald-500/50 text-white shadow-inner"
                />
              </div>
            </div>

            <div className="pt-8 border-t border-[#262626] space-y-6">
              <div>
                <h3 className="text-xl font-semibold text-white">Identidade do Bot</h3>
                <p className="text-neutral-400 text-sm">Configure como o bot se comporta nas conversas.</p>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
                {renderField('company', 'bot.nome', 'Nome do Bot', draftSettings, updateDraft)}
                {renderField('company', 'bot.tom_de_voz', 'Tom de Voz', draftSettings, updateDraft)}
                <div className="space-y-2">
                  <label className="text-xs font-bold text-neutral-400 uppercase tracking-wider px-1">Usar Emojis</label>
                  <select
                    value={getValue(draftSettings['company'], 'bot.usar_emojis') ? 'true' : 'false'}
                    onChange={(e) => updateDraft('company', 'bot.usar_emojis', e.target.value === 'true')}
                    className="w-full bg-[#0A0A0A] border border-[#262626] rounded-2xl px-4 py-3 focus:outline-none focus:border-emerald-500/50 text-white"
                  >
                    <option value="true" className="bg-secondary">Sim, usar emojis</option>
                    <option value="false" className="bg-secondary">Não</option>
                  </select>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ABA: LOCALIZAÇÃO */}
        {activeTab === 'localizacao' && draftSettings?.company?.empresa && (
          <div className="glass-panel p-8 rounded-3xl border border-[#262626] space-y-8 animate-in fade-in duration-500">
            <div className="flex justify-between items-end border-b border-[#262626] pb-6">
              <div>
                <h3 className="text-xl font-semibold text-white">Onde estamos</h3>
                <p className="text-neutral-400 text-sm">Informações exibidas na opção 5 do menu.</p>
              </div>
              <SaveButton category="company" savingStatus={savingStatus} settings={settings} draftSettings={draftSettings} onSave={handleSaveSection} />
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
              {renderField('company', 'empresa.endereco_completo', 'Endereço Completo', draftSettings, updateDraft)}
              {renderField('company', 'empresa.maps_link', 'Link do Google Maps', draftSettings, updateDraft)}
              {renderField('company', 'empresa.horario_funcionamento', 'Horário Comercial', draftSettings, updateDraft)}
              {renderField('company', 'empresa.horario_suporte', 'Suporte Técnico', draftSettings, updateDraft)}
            </div>
          </div>
        )}

        {/* ABA: MENU DIGITAL */}
        {activeTab === 'menu' && draftSettings?.menu && (() => {
          // O banco retorna menu.principal como objeto {dica, principal:[]} OU como array direto
          const menuArr = Array.isArray(draftSettings.menu.principal)
            ? draftSettings.menu.principal
            : Array.isArray(draftSettings.menu.principal?.principal)
              ? draftSettings.menu.principal.principal
              : Array.isArray(draftSettings.menu)
                ? draftSettings.menu
                : [];
          return menuArr.length > 0;
        })() && (
            <div className="space-y-6 animate-in fade-in duration-500">
              <div className="glass-panel p-8 rounded-3xl border border-[#262626] flex justify-between items-end">
                <div>
                  <h3 className="text-xl font-semibold text-white">Estrutura do Menu WhatsApp</h3>
                  <p className="text-neutral-400 text-sm">Personalize os títulos e as respostas detalhadas das opções.</p>
                </div>
                <SaveButton category="menu" savingStatus={savingStatus} settings={settings} draftSettings={draftSettings} onSave={handleSaveSection} />
              </div>

              <div className="grid grid-cols-1 gap-4">
                {(() => {
                  const menuArr = Array.isArray(draftSettings.menu.principal)
                    ? draftSettings.menu.principal
                    : Array.isArray(draftSettings.menu.principal?.principal)
                      ? draftSettings.menu.principal.principal
                      : Array.isArray(draftSettings.menu)
                        ? draftSettings.menu
                        : [];
                  return menuArr;
                })().map((item, index) => (
                  <div key={index}
                    className={`glass-panel rounded-2xl border transition-all duration-300 overflow-hidden ${openAccordion === index ? 'border-primary/30 ring-1 ring-primary/10' : 'border-[#262626] hover:border-white/10'
                      }`}
                  >
                    <button
                      onClick={() => setOpenAccordion(openAccordion === index ? null : index)}
                      className="w-full flex items-center justify-between p-6 text-left"
                    >
                      <div className="flex items-center gap-5">
                        <div className="w-10 h-10 bg-primary/10 text-primary rounded-xl flex items-center justify-center font-bold text-lg border border-primary/20">
                          {item.id}
                        </div>
                        <div>
                          <h4 className="text-white font-medium text-lg">{item.titulo}</h4>
                          <span className="text-xs text-neutral-400 uppercase font-bold tracking-widest bg-[#0A0A0A] px-2 py-0.5 rounded">
                            {item.acao === "iniciar_orcamento" ? "Fluxo de Lead" : item.acao === "mostrar_contato" ? "Dados de Contato" : "Texto Informativo"}
                          </span>
                        </div>
                      </div>
                      {openAccordion === index ? <ChevronUp className="w-5 h-5 text-neutral-400" /> : <ChevronDown className="w-5 h-5 text-neutral-400" />}
                    </button>

                    {openAccordion === index && (
                      <div className="px-6 pb-6 space-y-6 animate-in slide-in-from-top-2 duration-300">
                        <div className="h-px bg-[#0A0A0A] w-full mb-6" />

                        <div className="grid grid-cols-1 gap-6">
                          <div className="space-y-2">
                            <label className="text-xs font-bold text-neutral-400 uppercase tracking-wider px-1">Título da Opção</label>
                            <input
                              type="text"
                              value={item.titulo}
                              onChange={(e) => {
                                const rawPrincipal = draftSettings.menu.principal;
                                const newArr = Array.isArray(rawPrincipal)
                                  ? [...rawPrincipal]
                                  : [...(rawPrincipal?.principal || [])];
                                newArr[index] = { ...newArr[index], titulo: e.target.value };
                                if (Array.isArray(rawPrincipal)) {
                                  updateDraft('menu', 'principal', newArr);
                                } else {
                                  updateDraft('menu', 'principal', { ...rawPrincipal, principal: newArr });
                                }
                              }}
                              className="w-full bg-[#0A0A0A] border border-[#262626] rounded-2xl px-4 py-3 focus:outline-none focus:border-emerald-500/50 text-white"
                            />
                          </div>

                          {(index < 6) && (
                            <div className="space-y-2">
                              <label className="text-xs font-bold text-neutral-400 uppercase tracking-wider px-1 flex items-center gap-2">
                                <MessageSquare className="w-3 h-3" /> Resposta do Bot
                              </label>
                              <textarea
                                rows={6}
                                value={item.resposta || ''}
                                onChange={(e) => {
                                  const rawPrincipal = draftSettings.menu.principal;
                                  const newArr = Array.isArray(rawPrincipal)
                                    ? [...rawPrincipal]
                                    : [...(rawPrincipal?.principal || [])];
                                  newArr[index] = { ...newArr[index], resposta: e.target.value };
                                  if (Array.isArray(rawPrincipal)) {
                                    updateDraft('menu', 'principal', newArr);
                                  } else {
                                    updateDraft('menu', 'principal', { ...rawPrincipal, principal: newArr });
                                  }
                                }}
                                placeholder="Descreva o que o bot deve responder quando o cliente escolher esta opção..."
                                className="w-full bg-[#0A0A0A] border border-[#262626] rounded-2xl px-4 py-3 focus:outline-none focus:border-emerald-500/50 text-white text-sm leading-relaxed"
                              />
                              <p className="text-[10px] text-neutral-400 px-1">Suporta templates como &#123;nome&#125;, &#123;empresa&#125;, etc.</p>
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}



        {/* ABA: INTELIGÊNCIA ARTIFICIAL 🧠 */}
        {activeTab === 'ia' && (
          <div className="space-y-8 animate-in fade-in duration-500">

            {/* Bloco 1: Status e Modo */}
            <div className="glass-panel p-8 rounded-3xl border border-[#262626] space-y-8">
              <div className="flex justify-between items-end border-b border-[#262626] pb-6">
                <div>
                  <h3 className="text-xl font-semibold text-white flex items-center gap-3">
                    <Brain className="w-6 h-6 text-violet-400" /> Motor de Inteligência Artificial
                  </h3>
                  <p className="text-neutral-400 text-sm mt-1">Configure como a IA responde aos seus clientes.</p>
                </div>
                <SaveButton category="ai" savingStatus={savingStatus} settings={settings} draftSettings={draftSettings} onSave={handleSaveSection} />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                {/* Toggle ON/OFF */}
                <div className="space-y-3">
                  <label className="text-xs font-bold text-neutral-400 uppercase tracking-wider px-1">Status da IA</label>
                  <button
                    onClick={() => {
                      if (!draftSettings.ai) {
                        setDraftSettings(prev => ({ ...prev, ai: { enabled: true, mode: 'active', model: 'openai/gpt-4o-mini', temperature: 0.7, max_tokens: 500, business_prompt: '', limits: { max_messages_per_user_day: 20 } } }));
                      } else {
                        updateDraft('ai', 'enabled', !draftSettings.ai.enabled);
                      }
                    }}
                    className={`w-full flex items-center justify-between p-4 rounded-2xl border transition-all ${draftSettings?.ai?.enabled
                      ? 'bg-violet-500/10 border-violet-500/30 text-violet-300'
                      : 'bg-[#0A0A0A] border-[#262626] text-neutral-400'
                      }`}
                  >
                    <div className="flex items-center gap-3">
                      <Zap className={`w-5 h-5 ${draftSettings?.ai?.enabled ? 'text-violet-400' : 'text-white/20'}`} />
                      <span className="font-medium">{draftSettings?.ai?.enabled ? 'IA Ativada' : 'IA Desativada'}</span>
                    </div>
                    <div className={`w-12 h-7 rounded-full transition-all relative ${draftSettings?.ai?.enabled ? 'bg-violet-500' : 'bg-white/10'
                      }`}>
                      <div className={`absolute top-1 w-5 h-5 bg-white rounded-full shadow-md transition-all ${draftSettings?.ai?.enabled ? 'right-1' : 'left-1'
                        }`} />
                    </div>
                  </button>
                </div>

                {/* Modo de Operação */}
                <div className="space-y-3">
                  <label className="text-xs font-bold text-neutral-400 uppercase tracking-wider px-1">Modo de Operação</label>
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      onClick={() => {
                        if (!draftSettings.ai) {
                          setDraftSettings(prev => ({
                            ...prev,
                            ai: {
                              enabled: true,
                              mode: 'active',
                              fallback_only: false,
                              model: 'openai/gpt-4o-mini',
                              temperature: 0.7,
                              max_tokens: 500,
                              business_prompt: '',
                              limits: { max_messages_per_user_day: 20 }
                            }
                          }));
                        } else {
                          updateDraft('ai', 'mode', 'active');
                          updateDraft('ai', 'fallback_only', false);
                        }
                      }}
                      className={`p-4 rounded-2xl border text-left transition-all ${draftSettings?.ai?.mode === 'active'
                        ? 'bg-violet-500/10 border-violet-500/30'
                        : 'bg-[#0A0A0A] border-[#262626] hover:border-white/10'
                        }`}
                    >
                      <div className="text-sm font-bold text-white">🧠 Ativo</div>
                      <p className="text-[10px] text-neutral-400 mt-1">IA responde sempre que não houver fluxo ou menu ativo</p>
                    </button>
                    <button
                      onClick={() => {
                        if (!draftSettings.ai) {
                          setDraftSettings(prev => ({
                            ...prev,
                            ai: {
                              enabled: true,
                              mode: 'fallback',
                              fallback_only: true,
                              model: 'openai/gpt-4o-mini',
                              temperature: 0.7,
                              max_tokens: 500,
                              business_prompt: '',
                              limits: { max_messages_per_user_day: 20 }
                            }
                          }));
                        } else {
                          updateDraft('ai', 'mode', 'fallback');
                          updateDraft('ai', 'fallback_only', true);
                        }
                      }}
                      className={`p-4 rounded-2xl border text-left transition-all ${draftSettings?.ai?.mode === 'fallback' || draftSettings?.ai?.fallback_only
                        ? 'bg-violet-500/10 border-violet-500/30'
                        : 'bg-[#0A0A0A] border-[#262626] hover:border-white/10'
                        }`}
                    >
                      <div className="text-sm font-bold text-white">🔄 Fallback</div>
                      <p className="text-[10px] text-neutral-400 mt-1">IA só responde quando nenhuma opção é reconhecida</p>
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Bloco 2: Business Prompt */}
            <div className="glass-panel p-8 rounded-3xl border border-[#262626] space-y-6">
              <div className="border-b border-[#262626] pb-4">
                <h3 className="text-xl font-semibold text-white flex items-center gap-3">
                  <MessageSquare className="w-5 h-5 text-violet-400" /> Prompt do Negócio
                </h3>
                <p className="text-neutral-400 text-sm mt-1">Defina a personalidade, conhecimento e instruções da IA. Quanto mais detalhado, melhor a IA atenderá seus clientes.</p>
              </div>

              <div className="space-y-3">
                <label className="text-xs font-bold text-neutral-400 uppercase tracking-wider px-1 flex items-center gap-2">
                  <MessageSquare className="w-3 h-3" /> Instruções para a IA
                </label>
                <textarea
                  rows={12}
                  value={draftSettings?.ai?.business_prompt || ''}
                  onChange={(e) => updateDraft('ai', 'business_prompt', e.target.value)}
                  placeholder={`Exemplo:\nVocê é o WhataBotz, assistente da Noir Code Tech.\n\nNossos serviços:\n- Chatbots para WhatsApp\n- Automação de processos\n\nPreços:\n- Plano Básico: R$ 297/mês\n- Plano Pro: R$ 597/mês\n\nDiferenciais:\n- Atendimento 24/7\n- IA integrada`}
                  className="w-full bg-[#0d0f14]/50 border border-[#262626] rounded-2xl px-5 py-4 focus:outline-none focus:border-violet-500/50 focus:ring-1 focus:ring-violet-500/20 text-white text-sm leading-relaxed font-mono transition-all"
                />
                <div className="flex flex-wrap gap-2 mt-2">
                  <span className="text-[10px] text-neutral-400 bg-[#0A0A0A] px-2 py-1 rounded-lg">Variáveis disponíveis:</span>
                  {['{empresa}', '{bot_nome}', '{nome}', '{site}', '{email}', '{horario_funcionamento}', '{pagamento}', '{segmento}', '{saudacao}'].map(v => (
                    <span key={v} className="text-[10px] text-violet-300 bg-violet-500/10 px-2 py-1 rounded-lg font-mono border border-violet-500/20">{v}</span>
                  ))}
                </div>
              </div>
            </div>

            {/* Bloco 3: Parâmetros do Modelo */}
            <div className="glass-panel p-8 rounded-3xl border border-[#262626] space-y-6">
              <div className="border-b border-[#262626] pb-4">
                <h3 className="text-xl font-semibold text-white flex items-center gap-3">
                  <Sliders className="w-5 h-5 text-violet-400" /> Parâmetros do Modelo
                </h3>
                <p className="text-neutral-400 text-sm mt-1">Ajuste fino do comportamento da IA.</p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
                {/* Modelo */}
                <div className="space-y-3">
                  <label className="text-xs font-bold text-neutral-400 uppercase tracking-wider px-1">Modelo</label>
                  <select
                    value={draftSettings?.ai?.model || 'openai/gpt-4o-mini'}
                    onChange={(e) => updateDraft('ai', 'model', e.target.value)}
                    className="w-full bg-[#0A0A0A] border border-[#262626] rounded-2xl px-4 py-3 focus:outline-none focus:border-violet-500/50 text-white appearance-none cursor-pointer"
                  >
                    <option value="openai/gpt-4o-mini" className="bg-[#1a1d24]">GPT-4o Mini (Rápido)</option>
                    <option value="openai/gpt-4o" className="bg-[#1a1d24]">GPT-4o (Avançado)</option>
                    <option value="anthropic/claude-3-haiku" className="bg-[#1a1d24]">Claude 3 Haiku (Rápido)</option>
                    <option value="anthropic/claude-3.5-sonnet" className="bg-[#1a1d24]">Claude 3.5 Sonnet (Avançado)</option>
                    <option value="google/gemini-2.0-flash-001" className="bg-[#1a1d24]">Gemini 2.0 Flash (Rápido)</option>
                    <option value="meta-llama/llama-3.1-8b-instruct" className="bg-[#1a1d24]">Llama 3.1 8B (Gratuito)</option>
                  </select>
                </div>

                {/* Temperatura */}
                <div className="space-y-3">
                  <label className="text-xs font-bold text-neutral-400 uppercase tracking-wider px-1">
                    Temperatura: <span className="text-violet-300">{draftSettings?.ai?.temperature ?? 0.7}</span>
                  </label>
                  <input
                    type="range"
                    min="0" max="1" step="0.1"
                    value={draftSettings?.ai?.temperature ?? 0.7}
                    onChange={(e) => updateDraft('ai', 'temperature', parseFloat(e.target.value))}
                    className="w-full accent-violet-500 cursor-pointer"
                  />
                  <div className="flex justify-between text-[10px] text-neutral-400">
                    <span>Preciso</span>
                    <span>Criativo</span>
                  </div>
                </div>

                {/* Max Tokens */}
                <div className="space-y-3">
                  <label className="text-xs font-bold text-neutral-400 uppercase tracking-wider px-1">Máx. Tokens (Tamanho da Resposta)</label>
                  <input
                    type="number"
                    min={50} max={2000} step={50}
                    value={draftSettings?.ai?.max_tokens ?? 500}
                    onChange={(e) => updateDraft('ai', 'max_tokens', parseInt(e.target.value) || 500)}
                    className="w-full bg-[#0A0A0A] border border-[#262626] rounded-2xl px-4 py-3 focus:outline-none focus:border-violet-500/50 text-white"
                  />
                  <p className="text-[10px] text-neutral-400 px-1">500 ≈ 2 parágrafos. Recomendado: 300-700.</p>
                </div>
              </div>
            </div>

            {/* Bloco 4: Limites e Segurança */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
              <div className="glass-panel p-8 rounded-3xl border border-[#262626] space-y-6">
                <h3 className="text-lg font-semibold text-white flex items-center gap-2">
                  <Zap className="w-5 h-5 text-amber-400" /> Limites de Uso
                </h3>
                <div className="space-y-3">
                  <label className="text-xs font-bold text-neutral-400 uppercase tracking-wider px-1">Mensagens IA por usuário/dia</label>
                  <input
                    type="number"
                    min={1} max={100}
                    value={draftSettings?.ai?.limits?.max_messages_per_user_day ?? 20}
                    onChange={(e) => {
                      const val = parseInt(e.target.value) || 20;
                      const newLimits = { ...(draftSettings?.ai?.limits || {}), max_messages_per_user_day: val };
                      updateDraft('ai', 'limits', newLimits);
                    }}
                    className="w-full bg-[#0A0A0A] border border-[#262626] rounded-2xl px-4 py-3 focus:outline-none focus:border-violet-500/50 text-white"
                  />
                  <p className="text-[10px] text-neutral-400 px-1">Após atingir o limite, o bot usa respostas padrão.</p>
                </div>
              </div>


              {/* Bloco 5: Configuração de Provedor (JSON) ⚙️ */}
              <div className="glass-panel p-8 rounded-3xl border border-[#262626] space-y-6">
                <div className="border-b border-[#262626] pb-4 flex justify-between items-start">
                  <div>
                    <h3 className="text-xl font-semibold text-white flex items-center gap-3">
                      <Code className="w-5 h-5 text-violet-400" /> Configuração Universal (JSON)
                    </h3>
                    <p className="text-neutral-400 text-sm mt-1">Configure o endpoint e a chave secreta da sua IA favorita.</p>
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={() => {
                        const tpl = JSON.stringify(AI_TEMPLATES.openrouter, null, 2);
                        setJsonText(tpl);
                        updateDraft('ai', 'provider_config', AI_TEMPLATES.openrouter);
                        setJsonError(null);
                      }}
                      className="text-[10px] bg-[#0A0A0A] hover:bg-white/10 text-white px-3 py-1.5 rounded-lg border border-[#262626] transition-all"
                    >
                      Template OpenRouter
                    </button>
                    <button
                      onClick={() => {
                        const tpl = JSON.stringify(AI_TEMPLATES.openai, null, 2);
                        setJsonText(tpl);
                        updateDraft('ai', 'provider_config', AI_TEMPLATES.openai);
                        setJsonError(null);
                      }}
                      className="text-[10px] bg-[#0A0A0A] hover:bg-white/10 text-white px-3 py-1.5 rounded-lg border border-[#262626] transition-all"
                    >
                      Template OpenAI
                    </button>
                  </div>
                </div>

                <div className="space-y-4">
                  <div className="relative group">
                    <div className="absolute top-4 left-4 p-2 bg-violet-500/20 rounded-lg text-violet-300">
                      <Key className="w-4 h-4" />
                    </div>
                    <textarea
                      rows={8}
                      value={jsonText}
                      onChange={(e) => {
                        const val = e.target.value;
                        setJsonText(val);
                        try {
                          const parsed = JSON.parse(val);
                          updateDraft('ai', 'provider_config', parsed);
                          setJsonError(null);
                        } catch (err) {
                          setJsonError('JSON Inválido: Verifique se as aspas e chaves estão corretas.');
                        }
                      }}
                      className={`w-full bg-[#0d0f14] border-2 rounded-2xl pl-14 pr-5 py-4 focus:outline-none text-white text-xs font-mono transition-all ${jsonError ? 'border-red-500/40 focus:border-red-500' : 'border-[#262626] focus:border-violet-500/50'
                        }`}
                      placeholder={`{\n  "provider": "openrouter",\n  "apiUrl": "...",\n  "apiKey": "..."\n}`}
                    />
                    {jsonError && (
                      <p className="text-red-400 text-[10px] absolute -bottom-5 left-1 font-medium">{jsonError}</p>
                    )}
                  </div>

                  <div className="bg-violet-500/5 rounded-2xl p-4 border border-violet-500/10 mt-6">
                    <p className="text-[10px] text-violet-300 leading-relaxed">
                      <span className="font-bold">DICA:</span> O WhataBotz é compatível com qualquer API que use o padrão ChatCompletions.
                      Basta configurar o <code className="bg-violet-500/20 px-1 rounded">apiUrl</code> e a <code className="bg-violet-500/20 px-1 rounded">apiKey</code> corretos. Nunca compartilhe este JSON com estranhos!
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ABA: MENSAGENS E PERSONALIDADE */}
        {/* ABA: GESTÃO UNIDADE */}
        {activeTab === 'gestao' && (
          <div className="space-y-8 max-w-6xl mx-auto animate-in fade-in slide-in-from-bottom-4 duration-700">
            <header className="flex flex-col md:flex-row justify-between items-start md:items-center gap-6 border-b border-[#262626] pb-8">
              <div>
                <h3 className="text-2xl font-black text-white uppercase tracking-tighter flex items-center gap-3">
                  <Briefcase className="w-7 h-7 text-primary" /> Gestão da Unidade
                </h3>
                <p className="text-neutral-400 text-sm mt-1">Gerencie sua equipe, serviços profissionais e produtos de revenda.</p>
              </div>

              <button onClick={() => setGestaoSubTab('equipe')} className={`px-4 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all ${gestaoSubTab === 'equipe' ? 'bg-primary text-secondary' : 'text-neutral-400 hover:text-white'}`}>Equipe</button>
              <button onClick={() => setGestaoSubTab('catalogo')} className={`px-4 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all ${gestaoSubTab === 'catalogo' ? 'bg-primary text-secondary' : 'text-neutral-400 hover:text-white'}`}>Serviços</button>
              <button onClick={() => setGestaoSubTab('produtos')} className={`px-4 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all ${gestaoSubTab === 'produtos' ? 'bg-primary text-secondary' : 'text-neutral-400 hover:text-white'}`}>Produtos</button>
              <button onClick={() => setGestaoSubTab('usuarios')} className={`px-4 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all ${gestaoSubTab === 'usuarios' ? 'bg-primary text-secondary' : 'text-neutral-400 hover:text-white'}`}>Usuários</button>
            </header>

            {isGestaoLoading ? (
              <div className="py-24 flex flex-col items-center gap-4">
                <RefreshCw className="w-12 h-12 text-primary animate-spin" />
                <p className="text-neutral-400 font-bold uppercase text-[10px] tracking-[0.3em]">Sincronizando Dados...</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-8">
                {/* MÓDULO: EQUIPE (BARBEIROS) */}
                {gestaoSubTab === 'equipe' && (
                  professionals.filter(p => p.active).length > 0 ? (
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                      {professionals.filter(p => p.active).map(p => (
                        <div key={p.id} className="glass-panel p-6 rounded-[2.5rem] border border-[#262626] hover:border-primary/20 transition-all group">
                          <div className="flex justify-between items-start mb-6">
                            <div className="flex items-center gap-4">
                              <div className="w-14 h-14 bg-primary/10 rounded-2xl flex items-center justify-center border border-primary/20">
                                <Users className="w-7 h-7 text-primary" />
                              </div>
                              <div>
                                <h4 className="text-white font-bold">{p.name}</h4>
                                <p className="text-[10px] text-neutral-400 uppercase font-black tracking-widest">{p.role}</p>
                              </div>
                            </div>
                            <div className={`w-2 h-2 rounded-full ${p.active ? 'bg-emerald-500 shadow-[0_0_10px_#10b981]' : 'bg-red-500'}`} />
                          </div>

                          <div className="space-y-4 pt-4 border-t border-[#262626] text-[10px] font-bold text-neutral-400 uppercase tracking-tight">
                            <div className="flex justify-between">
                              <span>Especialidades</span>
                              <span className="text-white">{p.specialties?.length || 0} Itens</span>
                            </div>
                            <div className="flex flex-wrap gap-1 pt-2">
                              {Array.isArray(p.specialties) ? p.specialties.map(s => (
                                <span key={s} className="bg-[#0A0A0A] px-2 py-1 rounded-md border border-[#262626] text-primary/70">{s}</span>
                              )) : (
                                <span className="text-[9px] text-neutral-400 italic opacity-50">Nenhuma especialidade</span>
                              )}
                            </div>
                          </div>

                          <div className="grid grid-cols-1 gap-2 mt-6">
                            <button onClick={() => handleOpenProfModal(p)} className="py-3 bg-[#0A0A0A] hover:bg-primary hover:text-secondary rounded-2xl text-[10px] font-black uppercase tracking-widest transition-all">Editar Perfil</button>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <EmptyCollectionState
                      title="Nenhum profissional ativo ainda"
                      description="Sua empresa foi aprovada, mas a equipe operacional ainda não foi cadastrada. Você já pode usar o painel e adicionar profissionais quando estiver pronto."
                    />
                  )
                )}

                {/* MÓDULO: SERVIÇOS PROFISSIONAIS */}
                {gestaoSubTab === 'catalogo' && (
                  <div className="grid grid-cols-1 gap-4">
                    {dbServices.length > 0 ? dbServices.map(s => (
                      <div key={s.id} className="glass-panel p-6 rounded-3xl border border-[#262626] flex items-center justify-between group hover:border-emerald-500/20 transition-all">
                        <div className="flex items-center gap-6">
                          <div className="w-12 h-12 bg-emerald-500/10 rounded-2xl flex items-center justify-center border border-emerald-500/20 text-emerald-400">
                            <Scissors className="w-6 h-6" />
                          </div>
                          <div>
                            <h4 className="text-white font-bold">{s.name}</h4>
                            <p className="text-xs text-neutral-400">{s.description || 'Nenhuma descrição.'}</p>
                          </div>
                        </div>
                        <div className="flex items-center gap-8">
                          <div className="text-right">
                            <p className="text-[10px] text-neutral-400 uppercase font-black tracking-widest mb-1">Duração / Valor</p>
                            <div className="flex items-center gap-3">
                              <span className="flex items-center gap-1 text-sky-400 font-bold"><Clock className="w-3 h-3" /> {s.duration_min}min</span>
                              <span className="text-emerald-400 font-black text-lg">R$ {parseFloat(s.price).toFixed(2)}</span>
                            </div>
                            {s.commission_percent !== undefined && s.commission_percent !== null && (
                              <p className="text-[10px] text-neutral-400 uppercase tracking-widest mt-2">Comissão: {parseFloat(s.commission_percent).toFixed(1)}%</p>
                            )}
                          </div>
                          <div className="flex gap-2">
                            <button onClick={() => handleOpenServiceModal(s)} className="p-3 bg-[#0A0A0A] hover:bg-white/10 rounded-xl transition-all"><Settings2 className="w-5 h-5 text-neutral-400" /></button>
                            <button onClick={() => handleDeleteItem('service', s.id)} className="p-3 bg-[#0A0A0A] hover:bg-red-500/10 rounded-xl transition-all"><Trash2 className="w-5 h-5 text-red-400" /></button>
                          </div>
                        </div>
                      </div>
                    )) : (
                      <EmptyCollectionState
                        title="Nenhum serviço cadastrado"
                        description="Ainda não há serviços configurados para este tenant. O painel continua funcional e você pode adicionar o catálogo operacional manualmente."
                      />
                    )}

                    <button onClick={() => handleOpenServiceModal()} className="glass-panel p-8 rounded-3xl border border-dashed border-white/10 hover:border-emerald-500/40 flex items-center justify-center gap-4 transition-all text-neutral-400 hover:text-emerald-400 font-black uppercase text-[10px] tracking-widest">
                      <PlusCircle className="w-6 h-6" /> Adicionar Novo Serviço ou Produto
                    </button>
                  </div>
                )}

                {/* MÓDULO: PRODUTOS (ESTOQUE) */}
                {gestaoSubTab === 'produtos' && (
                  <div className="glass-panel p-8 rounded-[3rem] border border-[#262626] space-y-6">
                    <div className="flex justify-between items-center px-2">
                      <div className="flex gap-4">
                        <div className="bg-amber-500/10 p-3 rounded-2xl border border-amber-500/20"><ShoppingBag className="w-6 h-6 text-amber-500" /></div>
                        <div>
                          <h4 className="text-xl font-bold text-white uppercase tracking-tight">Produtos de Venda</h4>
                          <p className="text-[10px] text-neutral-400 font-black uppercase tracking-widest italic">{products.length} itens cadastrados</p>
                        </div>
                      </div>
                      <button onClick={fetchProducts} className="flex items-center gap-2 text-[10px] font-black uppercase text-primary tracking-widest hover:text-white transition-all"><RefreshCw className="w-4 h-4" /> Atualizar Estoque</button>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                      {products.length > 0 ? products.map(p => (
                        <div key={p.id} className="glass-panel p-6 rounded-[2.5rem] border border-[#262626] hover:border-amber-500/20 transition-all group relative">
                          <div className="flex justify-between items-start mb-4 pr-16 text-left">
                            <div className="space-y-1">
                              <div className="flex items-center gap-2">
                                <h4 className="text-white font-bold">{p.name}</h4>
                                {p.show_in_bot && <span className="text-[8px] bg-violet-500/20 text-violet-300 px-1.5 py-0.5 rounded-full border border-violet-500/30 flex items-center gap-1 font-black uppercase"><Smartphone className="w-2 h-2" /> Bot</span>}
                              </div>
                              <p className="text-[10px] text-neutral-400 uppercase font-black tracking-widest italic leading-tight">{p.description || 'Sem descrição'}</p>
                            </div>
                          </div>

                          <div className="flex justify-between items-end mt-8 pt-4 border-t border-[#262626]">
                            <div>
                              <p className="text-[10px] text-neutral-400 uppercase font-black tracking-widest mb-1">Preço unitário</p>
                              <p className="text-xl font-black text-amber-500">R$ {parseFloat(p.price || 0).toFixed(2)}</p>
                              {p.commission_percent !== undefined && p.commission_percent !== null && (
                                <p className="text-[10px] text-neutral-400 uppercase tracking-widest mt-2">Comissão: {parseFloat(p.commission_percent).toFixed(1)}%</p>
                              )}
                            </div>
                            <div className="text-right">
                              <p className="text-[10px] text-neutral-400 uppercase font-black tracking-widest mb-1">Estoque</p>
                              <p className={`text-sm font-bold ${p.stock <= 5 ? 'text-red-400' : 'text-white'}`}>{p.stock} un</p>
                            </div>
                          </div>

                          <div className="absolute top-6 right-6 flex items-center gap-3">
                            <div className="flex flex-col items-end gap-1">
                              <span className="text-[7px] font-black uppercase tracking-tighter text-neutral-400">No Bot</span>
                              <button
                                onClick={() => handleToggleBotVisibility(p)}
                                className={`w-8 h-4 rounded-full relative transition-all duration-300 shrink-0 ${p.show_in_bot ? 'bg-violet-500 shadow-[0_0_8px_rgba(139,92,246,0.4)]' : 'bg-white/10'}`}
                              >
                                <div className={`absolute top-0.5 w-3 h-3 rounded-full bg-white transition-all duration-300 ${p.show_in_bot ? 'left-4.5' : 'left-0.5'}`} style={{ left: p.show_in_bot ? '18px' : '2px' }} />
                              </button>
                            </div>

                            <div className="flex gap-2 opacity-0 group-hover:opacity-100 translate-x-4 group-hover:translate-x-0 transition-all duration-300">
                              <button onClick={() => handleOpenProductModal(p)} className="p-2 bg-[#0A0A0A] hover:bg-white/10 rounded-lg transition-all border border-[#262626]"><Sliders className="w-4 h-4 text-primary" /></button>
                              <button onClick={() => handleDeleteItem('product', p.id)} className="p-2 bg-[#0A0A0A] hover:bg-red-500/10 rounded-lg transition-all border border-[#262626] group/del"><Trash2 className="w-4 h-4 text-neutral-400 group-hover/del:text-red-400" /></button>
                            </div>
                          </div>
                        </div>
                      )) : (
                        <div className="md:col-span-2 lg:col-span-3">
                          <EmptyCollectionState
                            title="Nenhum produto cadastrado"
                            description="A área de estoque ainda está vazia. Isso não bloqueia o painel da empresa aprovada e nenhum item é publicado no bot automaticamente."
                          />
                        </div>
                      )}

                      <button onClick={() => handleOpenProductModal()} className="glass-panel p-8 rounded-[2.5rem] border border-dashed border-white/10 hover:border-amber-500/40 flex items-center justify-center gap-4 transition-all text-neutral-400 hover:text-amber-400 font-black uppercase text-[10px] tracking-widest">
                        <PlusCircle className="w-6 h-6" /> Adicionar Novo Produto
                      </button>
                    </div>
                  </div>
                )}

                {/* MÓDULO: USUÁRIOS (CONTROLE DE ACESSO) */}
                {gestaoSubTab === 'usuarios' && (
                  <div className="space-y-6">
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                      {users.length > 0 ? users.map(u => (
                        <div key={u.id} className="glass-panel p-6 rounded-[2.5rem] border border-[#262626] hover:border-primary/20 transition-all group relative overflow-hidden">
                          <div className={`absolute top-0 right-0 px-4 py-1 rounded-bl-2xl text-[8px] font-black uppercase tracking-widest ${getUserRole(u) === 'company_admin' ? 'bg-amber-500/20 text-amber-500' :
                              isSuperAdmin(u) ? 'bg-primary/20 text-primary' :
                                'bg-sky-500/20 text-sky-500'
                            }`}>
                            {getUserRole(u)}
                          </div>

                          <div className="flex justify-between items-start mb-6 pt-2">
                            <div className="flex items-center gap-4">
                              <div className={`w-14 h-14 rounded-2xl flex items-center justify-center border ${isSuperAdmin(u) ? 'bg-primary/10 border-primary/20' : 'bg-[#0A0A0A] border-white/10'
                                }`}>
                                {isSuperAdmin(u) ? <ShieldCheck className="w-7 h-7 text-primary" /> : <UserCheck className="w-7 h-7 text-neutral-400" />}
                              </div>
                              <div>
                                <h4 className="text-white font-bold">{u.name}</h4>
                                <div className="flex items-center gap-2">
                                  <p className="text-[10px] text-neutral-400 font-medium">{u.email || 'Sem e-mail'}</p>
                                  <span className="w-1 h-1 bg-white/10 rounded-full" />
                                  <p className="text-[10px] text-primary font-black uppercase tracking-widest">{u.cargo || 'Membro'}</p>
                                </div>
                              </div>
                            </div>
                          </div>

                          <div className="grid grid-cols-2 gap-2 mt-6 pt-6 border-t border-[#262626]">
                            <button onClick={() => handleOpenUserModal(u)} disabled={!canManageUserRecord(currentUser, u)} className={`py-3 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all ${canManageUserRecord(currentUser, u) ? 'bg-[#0A0A0A] hover:bg-primary hover:text-secondary' : 'bg-[#0A0A0A] text-white/10 cursor-not-allowed opacity-30'}`}>Editar</button>
                            {(() => {
                              const canChange = canManageUserPassword(currentUser, u);

                              if (!canChange) return (
                                <div className="py-3 bg-[#0A0A0A] text-white/5 cursor-not-allowed rounded-xl text-[10px] font-black uppercase tracking-widest transition-all inline-flex items-center justify-center gap-1 opacity-20">
                                  <Lock className="w-3 h-3" /> Protegido
                                </div>
                              );

                              return (
                                <button onClick={() => handleOpenPasswordModal(u)} className="py-3 bg-[#0A0A0A] hover:bg-amber-500/20 text-amber-500 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all inline-flex items-center justify-center gap-1">
                                  <Lock className="w-3 h-3" /> Senha
                                </button>
                              );
                            })()}
                            {(() => {
                              const targetIsSuperAdmin = isSuperAdmin(u);
                              const superAdminCount = users.filter(user => isSuperAdmin(user)).length;
                              const isLastSuperAdmin = targetIsSuperAdmin && superAdminCount <= 1;
                              const canManageRecord = canManageUserRecord(currentUser, u);

                              if (isLastSuperAdmin) {
                                return (
                                  <button
                                    onClick={() => alert('Não é possível remover o último Superadmin. Para excluir este usuário, você deve primeiro criar outro Superadmin no sistema.')}
                                    className="col-span-2 py-2 bg-[#0A0A0A] text-white/20 cursor-not-allowed rounded-xl text-[9px] font-black uppercase tracking-widest transition-all"
                                  >
                                    Remover Acesso (Bloqueado)
                                  </button>
                                );
                              }

                              if (!canManageRecord) {
                                return (
                                  <div className="col-span-2 py-2 bg-[#0A0A0A] text-white/10 cursor-not-allowed rounded-xl text-[9px] font-black uppercase tracking-widest transition-all opacity-30">
                                    Remover Acesso (Protegido)
                                  </div>
                                );
                              }

                              return (
                                <button
                                  onClick={() => handleDeleteItem('user', u.id)}
                                  className="col-span-2 py-2 bg-red-500/5 hover:bg-red-500/20 text-red-500 rounded-xl text-[9px] font-black uppercase tracking-widest transition-all"
                                >
                                  Remover Acesso
                                </button>
                              );
                            })()}
                          </div>
                        </div>
                      )) : (
                        <div className="md:col-span-2 lg:col-span-3">
                          <EmptyCollectionState
                            title="Nenhum usuário encontrado"
                            description="Ainda não há usuários adicionais cadastrados para esta empresa. O acesso inicial continua válido e você pode adicionar novas contas manualmente."
                          />
                        </div>
                      )}

                      <button onClick={() => handleOpenUserModal()} disabled={!canManageSettings(currentUser)} className={`glass-panel p-6 rounded-[2.5rem] border border-dashed flex flex-col items-center justify-center gap-4 transition-all group h-full min-h-[250px] ${canManageSettings(currentUser) ? 'border-white/10 hover:border-primary/50' : 'border-white/5 opacity-40 cursor-not-allowed'}`}>
                        <div className={`w-12 h-12 rounded-full flex items-center justify-center transition-all ${canManageSettings(currentUser) ? 'bg-[#0A0A0A] group-hover:bg-primary/20' : 'bg-[#0A0A0A]/60'}`}>
                          <PlusCircle className={`w-6 h-6 ${canManageSettings(currentUser) ? 'text-neutral-400 group-hover:text-primary' : 'text-white/20'}`} />
                        </div>
                        <p className="text-[10px] font-black text-neutral-400 uppercase tracking-widest">Novo Usuário</p>
                      </button>
                    </div>

                    <div className="p-6 bg-primary/5 border border-primary/10 rounded-2xl flex gap-4 items-start">
                      <Shield className="w-6 h-6 text-primary shrink-0 mt-1" />
                      <div>
                        <h5 className="text-white font-bold text-sm">Níveis de Permissão</h5>
                        <p className="text-xs text-neutral-400 mt-1 leading-relaxed">
                          **superadmin:** Controle global do SaaS e do tenant. <br />
                          **company_admin:** Administração da empresa com compatibilidade temporária para `admin` e `manager`. <br />
                          **staff / blocked_panel_user:** Operação limitada ou sem acesso ao painel administrativo principal.
                        </p>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* ABA: PERSONALIDADE & DICIONÁRIO */}
        {activeTab === 'personalidade' && draftSettings?.messages?.conversational && (
          <div className="space-y-12 max-w-5xl mx-auto animate-in fade-in slide-in-from-bottom-4 duration-700">

            <header className="flex justify-between items-center border-b border-[#262626] pb-8">
              <div>
                <h3 className="text-2xl font-black text-white uppercase tracking-tighter flex items-center gap-3">
                  <Sparkles className="w-7 h-7 text-primary" /> Personalidade do Bot
                </h3>
                <p className="text-neutral-400 text-sm mt-1">Configure o dicionário de palavras que o robô reconhece e como ele se comporta.</p>
              </div>
              <SaveButton category="messages" savingStatus={savingStatus} settings={settings} draftSettings={draftSettings} onSave={handleSaveSection} />
            </header>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
              {/* Saudações */}
              <KeywordEditor
                label="Saudações (Triggers)"
                value={draftSettings.messages.conversational.saudacoes_triggers || []}
                onChange={(tags) => updateDraft('messages', 'conversational.saudacoes_triggers', tags)}
                icon={Smartphone}
                color="primary"
                placeholder="Ex: oi, olá, salve..."
              />

              {/* Despedidas */}
              <KeywordEditor
                label="Despedidas (Triggers)"
                value={draftSettings.messages.conversational.despedidas_triggers || []}
                onChange={(tags) => updateDraft('messages', 'conversational.despedidas_triggers', tags)}
                icon={MessageSquare}
                color="red"
                placeholder="Ex: tchau, adeus, sair..."
              />

              {/* Agradecimentos */}
              <KeywordEditor
                label="Agradecimentos (Triggers)"
                value={draftSettings.messages.conversational.agradecimentos_triggers || []}
                onChange={(tags) => updateDraft('messages', 'conversational.agradecimentos_triggers', tags)}
                icon={Sparkles}
                color="emerald"
                placeholder="Ex: vlw, obg, valeu..."
              />

              {/* Confirmações */}
              <KeywordEditor
                label="Confirmações (Triggers)"
                value={draftSettings.messages.conversational.confirmacoes_triggers || []}
                onChange={(tags) => updateDraft('messages', 'conversational.confirmacoes_triggers', tags)}
                icon={CheckCircle2}
                color="blue"
                placeholder="Ex: ok, blz, entendi..."
              />

              {/* Identidade Meta */}
              <div className="md:col-span-2">
                <KeywordEditor
                  label="Gatilhos de Identidade (Quem é você?)"
                  value={draftSettings.messages.conversational.meta_triggers || []}
                  onChange={(tags) => updateDraft('messages', 'conversational.meta_triggers', tags)}
                  icon={Shield}
                  color="violet"
                  placeholder="Ex: quem é você, é robô, identidade..."
                />
              </div>
            </div>

            <div className="glass-panel p-10 rounded-[3rem] border border-[#262626] space-y-6">
              <h4 className="text-lg font-bold text-white uppercase tracking-tight flex items-center gap-2">
                <UserCheck className="w-5 h-5 text-primary" /> Identidade do Robô
              </h4>
              <p className="text-neutral-400 text-sm italic border-l-2 border-primary/20 pl-4 py-2 bg-primary/5 rounded-r-xl">
                Dica: O robô usa esses gatilhos para se apresentar e defender sua identidade de IA quando questionado.
              </p>

              <div className="space-y-4">
                <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest px-1">Resposta de Identidade</label>
                <textarea
                  rows={3}
                  value={draftSettings.messages.conversational.quem_sou_eu?.[0] || ""}
                  onChange={(e) => {
                    const newList = [...(draftSettings.messages.conversational.quem_sou_eu || [])];
                    newList[0] = e.target.value;
                    updateDraft('messages', 'conversational.quem_sou_eu', newList);
                  }}
                  className="w-full bg-[#0A0A0A] border border-[#262626] rounded-2xl px-6 py-5 focus:outline-none focus:border-emerald-500/50 text-white text-sm"
                  placeholder="Sou o BarbaBot, a IA da sua barbearia favorita! 🤖"
                />
              </div>
            </div>

            <div className="flex justify-end pt-8">
              <SaveButton category="messages" savingStatus={savingStatus} settings={settings} draftSettings={draftSettings} onSave={handleSaveSection} />
            </div>
          </div>
        )}

        {activeTab === 'mensagens' && (
          <div className="space-y-8 max-w-5xl mx-auto">

            {/* 1. Boas-Vindas e Menu */}
            <div className="glass-panel p-8 rounded-3xl border border-[#262626] space-y-8">
              <div className="flex justify-between items-center border-b border-[#262626] pb-6">
                <div>
                  <h3 className="text-2xl font-bold text-white flex items-center gap-3">
                    <Zap className="w-6 h-6 text-primary" /> Boas-Vindas & Startup
                  </h3>
                  <p className="text-neutral-400 text-sm mt-1">Configure as primeiras interações do robô com o cliente.</p>
                </div>
                <SaveButton category="messages" savingStatus={savingStatus} settings={settings} draftSettings={draftSettings} onSave={handleSaveSection} />
              </div>

              <div className="grid grid-cols-1 gap-8">
                {/* Boas-vindas (Array de Variantes) */}
                <div className="space-y-4">
                  <div className="flex justify-between items-center">
                    <label className="text-sm font-bold text-white flex items-center gap-2">
                      Variantes de Saudação Inicial
                    </label>
                    <span className="text-[10px] text-primary bg-primary/10 px-2 py-1 rounded-lg uppercase font-bold tracking-wider">Aleatório</span>
                  </div>
                  <div className="space-y-4">
                    {(draftSettings?.messages?.greetings?.boas_vindas || []).map((msg, idx) => (
                      <div key={idx} className="relative group">
                        <textarea
                          rows={3}
                          value={msg}
                          onChange={(e) => {
                            const newBoas = [...(draftSettings?.messages?.greetings?.boas_vindas || [])];
                            newBoas[idx] = e.target.value;
                            updateDraft('messages', 'greetings', { ...draftSettings?.messages?.greetings, boas_vindas: newBoas });
                          }}
                          className="w-full bg-[#0d0f14]/50 border border-[#262626] rounded-2xl px-5 py-4 focus:outline-none focus:border-emerald-500/50 text-white text-sm"
                        />
                        <button
                          onClick={() => {
                            const newBoas = (draftSettings?.messages?.greetings?.boas_vindas || []).filter((_, i) => i !== idx);
                            updateDraft('messages', 'greetings', { ...draftSettings?.messages?.greetings, boas_vindas: newBoas });
                          }}
                          className="absolute -top-2 -right-2 p-1.5 bg-red-500 text-white rounded-full opacity-0 group-hover:opacity-100 transition-opacity shadow-lg"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                    <button
                      onClick={() => {
                        const newBoas = [...(draftSettings?.messages?.greetings?.boas_vindas || []), 'Olá! 🤖 Boas-vindas ao nosso atendimento!'];
                        updateDraft('messages', 'greetings', { ...draftSettings?.messages?.greetings, boas_vindas: newBoas });
                      }}
                      className="w-full py-3 border-2 border-dashed border-[#262626] rounded-2xl text-neutral-400 hover:text-white hover:bg-[#0A0A0A] transition-all text-xs font-bold flex items-center justify-center gap-2"
                    >
                      <PlusCircle className="w-4 h-4" /> Adicionar Variante de Saudação
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                  <div className="space-y-3">
                    <label className="text-xs font-bold text-neutral-400 uppercase tracking-wider px-1">Pedido de Nome (Startup)</label>
                    <textarea
                      rows={3}
                      value={draftSettings?.messages?.greetings?.pedido_nome || ''}
                      onChange={(e) => updateDraft('messages', 'greetings', { ...draftSettings.messages.greetings, pedido_nome: e.target.value })}
                      placeholder="Ex: 😊 Antes de prosseguirmos! Como posso te chamar?"
                      className="w-full bg-[#0d0f14]/50 border border-[#262626] rounded-2xl px-5 py-3 focus:outline-none focus:border-emerald-500/50 text-white text-sm"
                    />
                  </div>
                  <div className="space-y-3">
                    <label className="text-xs font-bold text-neutral-400 uppercase tracking-wider px-1">Menu Principal (Template)</label>
                    <textarea
                      rows={3}
                      value={draftSettings?.messages?.greetings?.menu_principal || ''}
                      onChange={(e) => updateDraft('messages', 'greetings', { ...draftSettings.messages.greetings, menu_principal: e.target.value })}
                      placeholder="Ex: Perfeito, {nome}! Como posso te ajudar? {menu}"
                      className="w-full bg-[#0d0f14]/50 border border-[#262626] rounded-2xl px-5 py-3 focus:outline-none focus:border-emerald-500/50 text-white text-sm"
                    />
                    <div className="flex gap-2 text-[10px] text-neutral-400 font-mono">
                      Tags: <span className="text-primary">{`{nome}`}</span> <span className="text-primary">{`{menu}`}</span> <span className="text-primary">{`{dica}`}</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* 2. Fluxos e Validação */}
            <div className="glass-panel p-8 rounded-3xl border border-[#262626] space-y-8">
              <div className="flex justify-between items-center border-b border-[#262626] pb-6">
                <div>
                  <h3 className="text-2xl font-bold text-white flex items-center gap-3">
                    <RefreshCw className="w-6 h-6 text-primary" /> Fluxos & Validação
                  </h3>
                  <p className="text-neutral-400 text-sm mt-1">Controle as mensagens de confirmação e encerramento.</p>
                </div>
                <SaveButton category="messages" savingStatus={savingStatus} settings={settings} draftSettings={draftSettings} onSave={handleSaveSection} />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                <div className="space-y-3">
                  <label className="text-xs font-bold text-neutral-400 uppercase tracking-wider px-1">Confirmação de Dados Conhecidos</label>
                  <textarea
                    rows={4}
                    value={draftSettings?.messages?.flow_control?.confirmacao_dados || ''}
                    onChange={(e) => updateDraft('messages', 'flow_control', { ...draftSettings.messages.flow_control, confirmacao_dados: e.target.value })}
                    className="w-full bg-[#0d0f14]/50 border border-[#262626] rounded-2xl px-5 py-3 focus:outline-none focus:border-emerald-500/50 text-white text-sm font-mono"
                  />
                </div>
                <div className="space-y-3">
                  <label className="text-xs font-bold text-neutral-400 uppercase tracking-wider px-1">Lembrança de Protocolo</label>
                  <textarea
                    rows={4}
                    value={draftSettings?.messages?.flow_control?.protocolo || ''}
                    onChange={(e) => updateDraft('messages', 'flow_control', { ...draftSettings.messages.flow_control, protocolo: e.target.value })}
                    className="w-full bg-[#0d0f14]/50 border border-[#262626] rounded-2xl px-5 py-3 focus:outline-none focus:border-emerald-500/50 text-white text-sm"
                  />
                </div>
                <div className="space-y-3">
                  <label className="text-xs font-bold text-neutral-400 uppercase tracking-wider px-1">Cancelamento de Fluxo</label>
                  <textarea
                    rows={3}
                    value={draftSettings?.messages?.flow_control?.cancelamento || ''}
                    onChange={(e) => updateDraft('messages', 'flow_control', { ...draftSettings.messages.flow_control, cancelamento: e.target.value })}
                    className="w-full bg-[#0d0f14]/50 border border-[#262626] rounded-2xl px-5 py-3 focus:outline-none focus:border-emerald-500/50 text-white text-sm"
                  />
                </div>
                <div className="space-y-3">
                  <label className="text-xs font-bold text-neutral-400 uppercase tracking-wider px-1">Mensagem Final (Sucesso)</label>
                  <textarea
                    rows={3}
                    value={draftSettings?.messages?.fim_fluxo ? (Array.isArray(draftSettings.messages.fim_fluxo) ? draftSettings.messages.fim_fluxo[0] : draftSettings.messages.fim_fluxo) : ''}
                    onChange={(e) => updateDraft('messages', 'fim_fluxo', [e.target.value])}
                    className="w-full bg-[#0d0f14]/50 border border-[#262626] rounded-2xl px-5 py-3 focus:outline-none focus:border-emerald-500/50 text-white text-sm"
                  />
                </div>
              </div>

              {/* Tentativas de Entendimento (Fallbacks) */}
              <div className="space-y-6 pt-4 border-t border-[#262626]">
                <h4 className="text-sm font-bold text-white uppercase tracking-widest bg-[#0A0A0A] w-fit px-3 py-1 rounded-lg">💬 Fallbacks (Não entendi)</h4>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                  <div className="space-y-3">
                    <label className="text-xs font-bold text-neutral-400 uppercase tracking-wider px-1">Nível 1 (Primeira Falha)</label>
                    <textarea
                      rows={4}
                      value={draftSettings?.messages?.fallbacks?.nivel1 || ''}
                      onChange={(e) => updateDraft('messages', 'fallbacks', { ...draftSettings.messages.fallbacks, nivel1: e.target.value })}
                      className="w-full bg-[#0d0f14]/50 border border-[#262626] rounded-2xl px-5 py-3 focus:outline-none focus:border-emerald-500/50 text-white text-sm"
                    />
                  </div>
                  <div className="space-y-3">
                    <label className="text-xs font-bold text-neutral-400 uppercase tracking-wider px-1">Nível 2 (Segunda Falha / Crítico)</label>
                    <textarea
                      rows={4}
                      value={draftSettings?.messages?.fallbacks?.nivel2 || ''}
                      onChange={(e) => updateDraft('messages', 'fallbacks', { ...draftSettings.messages.fallbacks, nivel2: e.target.value })}
                      className="w-full bg-[#0d0f14]/50 border border-[#262626] rounded-2xl px-5 py-3 focus:outline-none focus:border-emerald-500/50 text-white text-sm"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* 3. Identidade e Conversacional */}
            <div className="glass-panel p-8 rounded-3xl border border-[#262626] space-y-8">
              <div className="flex justify-between items-center border-b border-[#262626] pb-6">
                <div>
                  <h3 className="text-2xl font-bold text-white flex items-center gap-3">
                    <Brain className="w-6 h-6 text-primary" /> Identidade & Conversacional
                  </h3>
                  <p className="text-neutral-400 text-sm mt-1">Personalidade do robô para respostas rápidas.</p>
                </div>
                <SaveButton category="messages" savingStatus={savingStatus} settings={settings} draftSettings={draftSettings} onSave={handleSaveSection} />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                {/* Saudações Rápidas */}
                <div className="space-y-3">
                  <label className="text-xs font-bold text-neutral-400 uppercase tracking-wider px-1">Respostas a Saudações (Oi, Tudo bem?)</label>
                  <textarea
                    rows={3}
                    value={(draftSettings?.messages?.conversational?.saudacao_respostas || []).join('\n')}
                    onChange={(e) => updateDraft('messages', 'conversational', { ...draftSettings.messages.conversational, saudacao_respostas: e.target.value.split('\n') })}
                    placeholder="Uma resposta por linha"
                    className="w-full bg-[#0d0f14]/50 border border-[#262626] rounded-2xl px-5 py-3 focus:outline-none focus:border-emerald-500/50 text-white text-sm"
                  />
                </div>
                {/* Despedidas */}
                <div className="space-y-3">
                  <label className="text-xs font-bold text-neutral-400 uppercase tracking-wider px-1">Respostas a Despedidas (Tchau, Até mais)</label>
                  <textarea
                    rows={3}
                    value={(draftSettings?.messages?.conversational?.despedida_respostas || []).join('\n')}
                    onChange={(e) => updateDraft('messages', 'conversational', { ...draftSettings.messages.conversational, despedida_respostas: e.target.value.split('\n') })}
                    placeholder="Uma resposta por linha"
                    className="w-full bg-[#0d0f14]/50 border border-[#262626] rounded-2xl px-5 py-3 focus:outline-none focus:border-emerald-500/50 text-white text-sm"
                  />
                </div>
                {/* Agradecimentos */}
                <div className="space-y-3">
                  <label className="text-xs font-bold text-neutral-400 uppercase tracking-wider px-1">Respostas a Agradecimentos (Obrigado)</label>
                  <textarea
                    rows={3}
                    value={(draftSettings?.messages?.conversational?.agradecimento_respostas || []).join('\n')}
                    onChange={(e) => updateDraft('messages', 'conversational', { ...draftSettings.messages.conversational, agradecimento_respostas: e.target.value.split('\n') })}
                    placeholder="Uma resposta por linha"
                    className="w-full bg-[#0d0f14]/50 border border-[#262626] rounded-2xl px-5 py-3 focus:outline-none focus:border-emerald-500/50 text-white text-sm"
                  />
                </div>
                {/* Identidade */}
                <div className="space-y-3">
                  <label className="text-xs font-bold text-neutral-400 uppercase tracking-wider px-1">Quem Sou Eu? (Identidade da IA)</label>
                  <textarea
                    rows={3}
                    value={(draftSettings?.messages?.conversational?.quem_sou_eu || []).join('\n')}
                    onChange={(e) => updateDraft('messages', 'conversational', { ...draftSettings.messages.conversational, quem_sou_eu: e.target.value.split('\n') })}
                    placeholder="Uma resposta por linha"
                    className="w-full bg-[#0d0f14]/50 border border-[#262626] rounded-2xl px-5 py-3 focus:outline-none focus:border-emerald-500/50 text-white text-sm"
                  />
                </div>
              </div>
            </div>

          </div>
        )}


        {/* ABA: INTELIGÊNCIA E FEEDBACK LOOP 🧠 */}
        {activeTab === 'inteligencia' && (
          <div className="space-y-8 animate-in fade-in duration-500">

            <div className="grid grid-cols-1 xl:grid-cols-2 gap-8">

              {/* PAINEL A: FILA DE FALLBACKS */}
              <div className="glass-panel p-8 rounded-3xl border border-[#262626] space-y-6 flex flex-col h-[700px]">
                <div className="flex justify-between items-center">
                  <div>
                    <h3 className="text-xl font-bold text-white flex items-center gap-2">
                      <Activity className="w-5 h-5 text-amber-500" /> Fila de Fallbacks
                    </h3>
                    <p className="text-xs text-neutral-400 uppercase font-bold tracking-widest mt-1">
                      {intelCounts.pending} mensagens pendentes para análise
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <textarea
                      value={analysisContext}
                      onChange={(e) => setAnalysisContext(e.target.value)}
                      placeholder="Contexto opcional (ex: trate como saudações)..."
                      className="bg-[#0A0A0A] border border-[#262626] rounded-xl px-3 py-1.5 text-[10px] text-white focus:outline-none focus:border-emerald-500/50 w-48 h-10 resize-none transition-all"
                    />
                    <button
                      onClick={handleAnalyzeFallbacks}
                      disabled={selectedFallbacks.length === 0 || intelLoading}
                      className={`px-6 py-2 rounded-xl text-sm font-bold transition-all flex items-center gap-2 ${selectedFallbacks.length > 0
                        ? 'bg-primary text-secondary'
                        : 'bg-[#0A0A0A] text-neutral-400 cursor-not-allowed'
                        }`}
                    >
                      <Brain className="w-4 h-4" /> Analisar
                    </button>
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto pr-2 custom-scrollbar space-y-3">
                  {fallbacks.length === 0 ? (
                    <div className="h-full flex flex-col items-center justify-center text-center space-y-4 opacity-50">
                      <CheckCircle2 className="w-12 h-12 text-emerald-500" />
                      <p className="text-sm font-medium">Tudo limpo por aqui!<br />Nenhum fallback pendente.</p>
                    </div>
                  ) : (
                    fallbacks.map(f => (
                      <div
                        key={f.id}
                        onClick={() => {
                          setSelectedFallbacks(prev =>
                            prev.includes(f.id) ? prev.filter(id => id !== f.id) : [...prev, f.id]
                          );
                        }}
                        className={`p-4 rounded-2xl border transition-all cursor-pointer group ${selectedFallbacks.includes(f.id)
                          ? 'bg-primary/10 border-primary/40'
                          : 'bg-[#0A0A0A] border-[#262626] hover:border-white/20'
                          }`}
                      >
                        <div className="flex justify-between items-start gap-3">
                          <div className="flex-1 space-y-1">
                            <p className="text-white text-sm font-medium leading-relaxed italic">"{f.message}"</p>
                            <div className="flex gap-2 flex-wrap pt-1">
                              <span className="text-[10px] bg-[#0A0A0A] px-2 py-0.5 rounded text-neutral-400 font-bold uppercase">{f.nome || 'Anônimo'}</span>
                              {f.intent_guess && <span className="text-[10px] bg-amber-500/10 text-amber-500 px-2 py-0.5 rounded font-bold uppercase border border-amber-500/20">~ {f.intent_guess}</span>}
                              <span className="text-[10px] text-neutral-400 py-0.5">{new Date(f.created_at).toLocaleTimeString()}</span>
                            </div>
                          </div>
                          <div className={`w-5 h-5 rounded-md border flex items-center justify-center transition-all ${selectedFallbacks.includes(f.id) ? 'bg-primary border-primary' : 'border-white/20 group-hover:border-white/40'
                            }`}>
                            {selectedFallbacks.includes(f.id) && <CheckCircle2 className="w-4 h-4 text-secondary" />}
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* PAINEL B: SUGESTÕES DA IA */}
              <div className="glass-panel p-8 rounded-3xl border border-[#262626] space-y-6 flex flex-col h-[700px]">
                <div>
                  <h3 className="text-xl font-bold text-white flex items-center gap-2">
                    <Zap className="w-5 h-5 text-primary" /> Sugestões de Evolução
                  </h3>
                  <p className="text-xs text-neutral-400 uppercase font-bold tracking-widest mt-1">
                    Aprovação manual necessária
                  </p>
                </div>

                <div className="flex-1 overflow-y-auto pr-2 custom-scrollbar space-y-4">
                  {suggestions.length === 0 ? (
                    <div className="h-full flex flex-col items-center justify-center text-center space-y-4 opacity-50">
                      <Brain className="w-12 h-12 text-primary animate-pulse" />
                      <p className="text-sm font-medium">Selecione mensagens à esquerda<br />e clique em "Analisar" para gerar sugestões.</p>
                    </div>
                  ) : (
                    suggestions.map(s => (
                      <div key={s.id} className="bg-[#0A0A0A] rounded-3xl border border-[#262626] overflow-hidden flex flex-col">
                        <div className="p-6 space-y-4">
                          <div className="flex justify-between items-center">
                            <div className="flex items-center gap-2">
                              <div className="h-2 w-24 bg-white/10 rounded-full overflow-hidden">
                                <div className="h-full bg-primary" style={{ width: `${s.confidence * 100}%` }} />
                              </div>
                              <span className="text-[10px] font-black text-primary">{Math.round(s.confidence * 100)}% CONFIDENCE</span>
                            </div>
                            <span className="text-[10px] bg-[#0A0A0A] px-2 py-0.5 rounded text-neutral-400 font-bold uppercase">{s.suggestion_type}</span>
                          </div>

                          <div className="space-y-1">
                            <h4 className="text-white font-bold text-sm uppercase flex items-center gap-2">
                              {s.suggestion_type === 'keyword' ? <PlusCircle className="w-4 h-4 text-emerald-500" /> : <Settings2 className="w-4 h-4 text-amber-500" />}
                              {s.target_intent}
                            </h4>
                            <p className="text-neutral-400 text-xs leading-relaxed">{s.suggestion}</p>
                          </div>

                          {s.payload?.gatilhos && (
                            <div className="flex flex-wrap gap-2 pt-2">
                              {s.payload.gatilhos.map(g => (
                                <span key={g} className="text-[10px] bg-primary/10 border border-primary/20 text-primary px-2 py-1 rounded-lg font-bold italic">"{g}"</span>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="grid grid-cols-2 border-t border-[#262626]">
                          <button
                            onClick={() => handleDismissSuggestion(s.id)}
                            className="py-4 text-[10px] font-black uppercase tracking-widest text-neutral-400 hover:bg-red-500/10 hover:text-red-400 transition-all border-r border-[#262626]"
                          >
                            Descartar
                          </button>
                          <button
                            onClick={() => handleApplySuggestion(s.id)}
                            className="py-4 text-[10px] font-black uppercase tracking-widest text-emerald-400 hover:bg-emerald-500/10 transition-all"
                          >
                            Aprovar e Aplicar
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>

            {/* PAINEL C: PLANTÃO DE ATENDIMENTO (HUMAN TOGGLE) 🎧 */}
            <div className="glass-panel p-10 rounded-[3rem] border border-[#262626] space-y-8 bg-gradient-to-br from-white/[0.02] to-transparent">
              <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-6">
                <div className="space-y-2">
                  <h3 className="text-2xl font-black text-white uppercase tracking-tighter flex items-center gap-3">
                    <Monitor className="w-7 h-7 text-primary" /> Plantão de Atendimento
                  </h3>
                  <p className="text-neutral-400 text-sm">Controle manualmente se o atendimento humano está ativo ou em pausa.</p>
                </div>

                <div className="flex items-center gap-4 bg-[#0A0A0A] p-2 rounded-2xl border border-[#262626]">
                  <button
                    onClick={() => {
                      const current = draftSettings?.company?.atendimento || { online: true };
                      updateDraft('company', 'atendimento', { ...current, online: !current.online });
                    }}
                    className={`flex items-center gap-3 px-6 py-3 rounded-xl font-bold transition-all ${(draftSettings?.company?.atendimento?.online !== false)
                      ? 'bg-emerald-500 text-secondary shadow-[0_0_20px_rgba(16,185,129,0.3)]'
                      : 'bg-white/10 text-neutral-400 opacity-50'
                      }`}
                  >
                    <Activity className="w-4 h-4" /> ONLINE
                  </button>
                  <button
                    onClick={() => {
                      const current = draftSettings?.company?.atendimento || { online: true };
                      updateDraft('company', 'atendimento', { ...current, online: !current.online });
                    }}
                    className={`flex items-center gap-3 px-6 py-3 rounded-xl font-bold transition-all ${(draftSettings?.company?.atendimento?.online === false)
                      ? 'bg-red-500 text-white shadow-[0_0_20px_rgba(239,68,68,0.3)]'
                      : 'bg-white/10 text-neutral-400 opacity-50'
                      }`}
                  >
                    <RefreshCw className="w-4 h-4" /> EM PAUSA
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                <div className="space-y-4">
                  <label className="text-xs font-bold text-emerald-400 uppercase tracking-widest px-1 flex items-center gap-2">
                    <CheckCircle2 className="w-3 h-3" /> Resposta (Quando Online)
                  </label>
                  <textarea
                    rows={4}
                    value={draftSettings?.company?.atendimento?.msg_disponivel || ''}
                    onChange={(e) => {
                      const current = draftSettings?.company?.atendimento || {};
                      updateDraft('company', 'atendimento', { ...current, msg_disponivel: e.target.value });
                    }}
                    placeholder="Ex: Já avisei meus especialistas, aguarde um momento..."
                    className="w-full bg-[#0A0A0A] border border-[#262626] rounded-2xl px-5 py-4 focus:outline-none focus:border-emerald-500/50 text-white text-sm"
                  />
                </div>
                <div className="space-y-4">
                  <label className="text-xs font-bold text-red-400 uppercase tracking-widest px-1 flex items-center gap-2">
                    <Activity className="w-3 h-3" /> Resposta (Quando em Pausa)
                  </label>
                  <textarea
                    rows={4}
                    value={draftSettings?.company?.atendimento?.msg_indisponivel || ''}
                    onChange={(e) => {
                      const current = draftSettings?.company?.atendimento || {};
                      updateDraft('company', 'atendimento', { ...current, msg_indisponivel: e.target.value });
                    }}
                    placeholder="Ex: No momento estamos em pausa, deixe sua dúvida..."
                    className="w-full bg-[#0A0A0A] border border-[#262626] rounded-2xl px-5 py-4 focus:outline-none focus:border-red-500/50 text-white text-sm"
                  />
                </div>
              </div>

              <div className="flex justify-end pt-4">
                <SaveButton category="company" savingStatus={savingStatus} settings={settings} draftSettings={draftSettings} onSave={handleSaveSection} />
              </div>
            </div>

            {/* PAINEL D: EDITOR DE INTENÇÕES */}
            <div className="glass-panel p-10 rounded-[3rem] border border-[#262626] space-y-8">
              <div className="flex justify-between items-end">
                <div className="space-y-2">
                  <h3 className="text-2xl font-black text-white uppercase tracking-tighter">Editor de Intenções</h3>
                  <p className="text-neutral-400 text-sm">Gerencie os gatilhos que acionam cada resposta do bot.</p>
                </div>
                <SaveButton category="intents" savingStatus={savingStatus} settings={settings} draftSettings={draftSettings} onSave={handleSaveSection} />
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-12">
                {/* Lista de Intents - SIDEBAR ESTILIZADA */}
                <div className="space-y-4">
                  <label className="text-[10px] font-black text-neutral-400 uppercase tracking-[0.2em] px-1 italic">Selecione o Contexto</label>
                  <div className="space-y-2 max-h-[450px] overflow-y-auto pr-2 custom-scrollbar">
                    {draftSettings?.intents && Object.keys(draftSettings.intents).filter(k => k !== 'principal').map(key => (
                      <button
                        key={key}
                        onClick={() => setActiveIntentKey(key)}
                        className={`w-full text-left px-6 py-5 rounded-[1.5rem] border transition-all flex items-center justify-between group ${activeIntentKey === key
                          ? 'bg-emerald-500 border-emerald-500 text-secondary shadow-[0_10px_30px_rgba(16,185,129,0.2)]'
                          : 'bg-[#0A0A0A] border-[#262626] text-neutral-400 hover:border-white/10'
                          }`}
                      >
                        <span className={`font-bold text-[10px] uppercase tracking-[0.2em] ${activeIntentKey === key ? 'text-secondary' : 'text-neutral-400'}`}>
                          {key.replace(/_/g, ' ')}
                        </span>
                        <ChevronRight className={`w-4 h-4 transition-all ${activeIntentKey === key ? 'translate-x-1 opacity-100' : 'opacity-0 -translate-x-2'}`} />
                      </button>
                    ))}
                  </div>
                </div>

                {/* Editor de Gatilhos - PAINEL ESTILIZADO */}
                <div className="lg:col-span-2 space-y-6">
                  {activeIntentKey ? (
                    <div className="space-y-6 animate-in slide-in-from-right-4 duration-500">
                      <div className="bg-white/[0.02] p-10 rounded-[3rem] border border-[#262626] space-y-10">
                        {/* Seção de Gatilhos */}
                        <div className="space-y-5">
                          <label className="text-[10px] font-black text-neutral-400 uppercase tracking-[0.2em] px-1 italic">
                            Gatilhos para: {activeIntentKey.replace(/_/g, ' ').toUpperCase()}
                          </label>
                          <div className="flex flex-wrap gap-3 p-8 bg-[#0A0A0A] rounded-[2rem] border border-[#262626] min-h-[140px] items-start shadow-inner">
                            {draftSettings.intents[activeIntentKey]?.gatilhos?.map((g, idx) => (
                              <div key={idx} className="flex items-center gap-3 bg-[#0A0A0A] border border-white/10 pl-6 pr-4 py-3 rounded-2xl text-xs group hover:bg-white/10 transition-all cursor-default">
                                <span className="text-white/70 font-medium lowercase italic tracking-wide">{g}</span>
                                <button
                                  onClick={() => {
                                    const newGatilhos = draftSettings.intents[activeIntentKey].gatilhos.filter((_, i) => i !== idx);
                                    updateDraft('intents', `${activeIntentKey}.gatilhos`, newGatilhos);
                                  }}
                                  className="text-white/20 hover:text-red-400 transition-all text-xl leading-none flex items-center justify-center w-5 h-5 rounded-full hover:bg-red-500/10"
                                >
                                  ×
                                </button>
                              </div>
                            ))}
                            <button
                              onClick={() => {
                                const nova = prompt('Digite a nova palavra ou frase gatilho:');
                                if (nova) {
                                  const current = draftSettings.intents[activeIntentKey].gatilhos || [];
                                  updateDraft('intents', `${activeIntentKey}.gatilhos`, [...new Set([...current, nova.toLowerCase().trim()])]);
                                }
                              }}
                              className="flex items-center gap-2 px-6 py-3 rounded-2xl border border-dashed border-white/10 text-[10px] font-black uppercase tracking-[0.2em] text-neutral-400 hover:border-emerald-500/50 hover:text-emerald-500 hover:bg-emerald-500/5 transition-all"
                            >
                              <PlusCircle className="w-3 h-3" /> Adicionar
                            </button>
                          </div>
                        </div>

                        {/* Seção de Ação */}
                        <div className="space-y-5">
                          <label className="text-[10px] font-black text-neutral-400 uppercase tracking-[0.2em] px-1 italic">Ação Executada</label>
                          <div className="px-8 py-6 bg-black/60 rounded-[1.5rem] border border-[#262626] text-[10px] text-white/40 font-mono uppercase tracking-[0.3em] flex items-center justify-between shadow-inner">
                            <span>{draftSettings.intents[activeIntentKey]?.acao || 'NENHUMA (INFORMATIVA)'}</span>
                            <div className="w-2 h-2 rounded-full bg-emerald-500/20 animate-pulse" />
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="h-full min-h-[400px] flex flex-col items-center justify-center text-center space-y-6 opacity-20 group">
                      <div className="p-8 rounded-full bg-[#0A0A0A] border border-[#262626] group-hover:scale-110 transition-transform duration-700">
                        <Sliders className="w-16 h-16 text-white" />
                      </div>
                      <p className="font-black uppercase tracking-[0.3em] text-[10px] italic">Selecione uma intenção para editar</p>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* NOVOS COMPONENTES ISOLADOS (SEM PERDA DE FOCO) */}
        <ProfessionalModal
          show={showProfModal}
          onClose={handleCloseProfModal}
          onSave={handleSaveProfessional}
          editingItem={editingItem}
          onDelete={handleDeleteItem}
          form={profForm}
          setForm={setProfForm}
        />

        <AddMemberModal
          show={showAddMemberModal}
          onClose={() => setShowAddMemberModal(false)}
          users={users}
          onConfirm={handleAddMemberConfirm}
        />

        <ServiceModal
          show={showServiceModal}
          onClose={handleCloseServiceModal}
          onSave={handleSaveService}
          editingItem={editingItem}
          form={serviceForm}
          setForm={setServiceForm}
        />

        <UserModal
          show={showUserModal}
          onClose={() => setShowUserModal(false)}
          onSave={handleSaveUser}
          editingItem={editingItem}
          form={userForm}
          setForm={setUserForm}
          professionals={professionals}
        />

        <PasswordModal
          show={showPasswordModal}
          onClose={() => setShowPasswordModal(false)}
          onSave={handleSavePassword}
          editingItem={editingItem}
          form={passwordForm}
          setForm={setPasswordForm}
        />

        <ProductModal
          show={showProductModal}
          onClose={handleCloseProductModal}
          onSave={handleSaveProduct}
          editingItem={editingItem}
          form={productForm}
          setForm={setProductForm}
        />


      </div>

      {/* PAINEL GLOBAL: MENSAGENS DE SISTEMA */}
      {systemMessage && (
        <div className="fixed bottom-10 right-10 z-[100] animate-in slide-in-from-right-10 duration-500">
          <div className={`p-6 rounded-[2rem] border shadow-2xl flex items-center gap-4 min-w-[300px] ${systemMessage.type === 'success' ? 'bg-emerald-500 border-emerald-400 text-secondary' :
            systemMessage.type === 'error' ? 'bg-red-500 border-red-400 text-white' :
              'bg-primary border-primary/20 text-secondary'
            }`}>
            <div className="p-2 bg-white/20 rounded-xl">
              {systemMessage.type === 'success' ? <CheckCircle2 className="w-6 h-6" /> : <AlertCircle className="w-6 h-6" />}
            </div>
            <div>
              <p className="text-xs font-black uppercase tracking-widest opacity-60">{systemMessage.type === 'success' ? 'Sucesso' : 'Erro'}</p>
              <p className="text-sm font-bold">{systemMessage.text}</p>
            </div>
            <button onClick={() => setSystemMessage(null)} className="ml-auto p-2 hover:bg-white/10 rounded-lg transition-all">
              ×
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
