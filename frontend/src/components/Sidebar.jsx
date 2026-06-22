import { useEffect, useState } from 'react';
import { NavLink } from 'react-router-dom';
import { LayoutDashboard, Users, MessageSquareText, Settings, Database, Calendar, DollarSign, Image, LogOut, User, Lock, ClipboardList } from 'lucide-react';
import { API_URL, fetchWithAuth, logout, getCurrentUser, isAdminLike } from '../api';

import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

function cx(...inputs) {
  return twMerge(clsx(inputs));
}

export function Sidebar() {
  const [logo, setLogo] = useState("/logo-full.png");
  const currentUser = getCurrentUser();

  useEffect(() => {
    fetchWithAuth(`${API_URL}/api/settings`)
      .then(r => r.json())
      .then(d => {
        // Busca a logo em múltiplos lugares possíveis para garantir compatibilidade
        const logoUrl = d.company?.empresa?.dash_logo_url ||
          d.company?.principal?.dash_logo_url ||
          d.company?.principal?.empresa?.dash_logo_url;

        if (logoUrl) {
          setLogo(`${API_URL.replace('/api', '')}${logoUrl}`);
        }
      })
      .catch(e => console.error('Erro ao carregar logo no sidebar:', e));
  }, []);

  const links = [
    { to: '/app', icon: LayoutDashboard, label: 'Visão Geral' },
    { to: '/app/appointments', icon: Calendar, label: 'Agendamentos' },
    { to: '/app/finance', icon: DollarSign, label: 'Financeiro' },
    { to: '/app/leads', icon: Users, label: 'Mensagens' },

    { to: '/app/flows', icon: MessageSquareText, label: 'Fluxos & Respostas' },
    ...(isAdminLike(currentUser) ? [{ to: '/app/admin/registration-requests', icon: ClipboardList, label: 'Solicitações' }] : []),
    { to: '/app/database', icon: Database, label: 'Banco de Dados', locked: true },
    { to: '/app/gallery', icon: Image, label: 'Galeria de Cortes' },
    { to: '/app/settings', icon: Settings, label: 'Configurações' },
  ];

  return (
    <aside className="w-80 bg-[#0A0A0A] border-r border-[#262626] h-screen sticky top-0 flex flex-col transition-all duration-300">
      <div className="p-4 flex items-center justify-center gap-3">
        <img src={logo} alt="Whatabotz" className="h-[250px] w-[250px] drop-shadow-md object-contain" />
      </div>

      <nav className="flex-1 px-4 mt-6 space-y-2">
        {links.map((link) => (
          <NavLink
            key={link.to}
            to={link.to}
            end={link.to === '/app'}
            className={({ isActive }) =>
              cx(
                "flex items-center gap-3 px-4 py-3 rounded-lg font-medium transition-all duration-200",
                isActive
                    ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20"
                    : link.locked
                        ? "bg-white/5 text-neutral-500 border border-[#262626] hover:bg-white/10 hover:text-neutral-400"
                        : "text-neutral-400 hover:bg-white/5 hover:text-white"
            )
            }
          >
            <link.icon className="w-5 h-5" />
            <span className="flex-1">{link.label}</span>
            {link.locked && <Lock className="w-4 h-4 text-primary" />}
          </NavLink>
        ))}
      </nav>

      <div className="mt-auto p-4 space-y-4">
      {/* Card do Usuário Logado */}
      {getCurrentUser() && (
        <div className="p-4 bg-[#121212] rounded-2xl border border-[#262626] flex items-center gap-3">
          <div className="w-10 h-10 rounded-full bg-emerald-500/20 flex items-center justify-center border border-emerald-500/30">
            <User className="w-5 h-5 text-emerald-400" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-xs font-black text-white truncate uppercase tracking-tighter">{getCurrentUser().name}</p>
            <p className="text-[9px] text-neutral-400 uppercase font-bold tracking-widest">{getCurrentUser().role}</p>
          </div>
        </div>
      )}

      <button
        onClick={logout}
        className="w-full flex items-center gap-3 px-4 py-3 rounded-lg font-medium text-red-400 hover:bg-red-500/10 transition-all duration-200"
      >
        <LogOut className="w-5 h-5" />
        Sair do Sistema
      </button>

      <div className="text-xs text-neutral-400 text-center pt-2">
        Whatabotz v2.3.9
      </div>
    </div>
    </aside>
  );
}
