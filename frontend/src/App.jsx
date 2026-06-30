import { useEffect, useState } from 'react';
import { Navigate, Outlet, Route, Routes, useLocation, useNavigate, useOutletContext } from 'react-router-dom';
import { Shield } from 'lucide-react';
import { Sidebar } from './components/Sidebar';
import Dashboard from './pages/Dashboard';
import Appointments from './pages/Appointments';
import Finance from './pages/Finance';
import Leads from './pages/Leads';
import Settings from './pages/Settings';
import Flows from './pages/Flows';
import Database from './pages/Database';
import Gallery from './pages/Gallery';
import Login from './pages/Login';
import ShadowSec from './pages/ShadowSec';
import SoundNotification from './components/SoundNotification';
import LandingPage from './pages/LandingPage';
import Signup from './pages/Signup';
import RegistrationRequests from './pages/RegistrationRequests';
import { DASHBOARD_HOME } from './api';
import { useAuth } from './auth/AuthContext';

const SESSION_INVALID_REASON = 'session-invalid';

function ShadowSecGuard({ unlocked, onRequireAccess, children }) {
  useEffect(() => {
    if (!unlocked) {
      onRequireAccess();
    }
  }, [unlocked, onRequireAccess]);

  if (!unlocked) {
    return (
      <div className="mt-20 text-center text-neutral-400">
        <p className="text-sm font-semibold uppercase tracking-wider">Area de Seguranca Protegida</p>
        <p className="text-xs mt-3">Digite a senha para liberar o acesso ao ShadowSec.</p>
      </div>
    );
  }

  return children;
}

function AppShell() {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, companyId } = useAuth();
  const [shadowSecUnlocked, setShadowSecUnlocked] = useState(false);
  const [showShadowSecModal, setShowShadowSecModal] = useState(false);

  useEffect(() => {
    if (!showShadowSecModal) return undefined;

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        closeShadowSecModal();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showShadowSecModal]);

  const openShadowSecModal = () => {
    setShowShadowSecModal(true);
  };

  const closeShadowSecModal = () => {
    setShowShadowSecModal(false);
    if (location.pathname === '/app/shadowsec' && !shadowSecUnlocked) {
      navigate(DASHBOARD_HOME, { replace: true });
    }
  };

  const handleShadowSecUnlock = (event) => {
    event.preventDefault();
    setShadowSecUnlocked(true);
    setShowShadowSecModal(false);
    navigate('/app/shadowsec');
  };

  return (
    <div className="flex min-h-screen bg-black">
      <SoundNotification />
      <Sidebar />
      <main className="flex-1 overflow-y-auto p-8">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <div className="rounded-2xl border border-[#262626] bg-[#0f0f0f] px-4 py-3">
            <p className="text-[10px] font-black uppercase tracking-[0.2em] text-neutral-500">Sessão autenticada</p>
            <div className="mt-2 flex flex-wrap items-center gap-3 text-sm">
              <span className="font-semibold text-white">{user?.name || 'Usuário autenticado'}</span>
              {companyId && (
                <span className="rounded-full border border-emerald-500/25 bg-emerald-500/10 px-3 py-1 text-[10px] font-black uppercase tracking-[0.2em] text-emerald-300">
                  Tenant {companyId}
                </span>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={openShadowSecModal}
            title="Area de Seguranca"
            className="inline-flex items-center justify-center rounded-xl border border-[#262626] bg-[#111111] p-2.5 text-neutral-300 transition-all duration-200 hover:border-emerald-500/40 hover:text-emerald-400"
          >
            <Shield className="h-5 w-5" />
          </button>
        </div>
        <Outlet context={{ shadowSecUnlocked, openShadowSecModal }} />
      </main>

      {showShadowSecModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md space-y-5 rounded-3xl border border-[#262626] bg-[#111111] p-6 shadow-2xl">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.2em] text-neutral-400">Area restrita de seguranca</p>
                <h3 className="mt-1 text-lg font-bold text-white">Acesso ao ShadowSec</h3>
              </div>
              <button
                type="button"
                onClick={closeShadowSecModal}
                className="px-2 text-xl leading-none text-neutral-400 hover:text-white"
                aria-label="Fechar"
              >
                x
              </button>
            </div>

            <form onSubmit={handleShadowSecUnlock} className="space-y-4">
              <p className="text-sm leading-relaxed text-neutral-300">
                O acesso ao ShadowSec agora reutiliza a sua sessao autenticada do painel e nao depende mais de senha embutida no frontend.
              </p>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={closeShadowSecModal}
                  className="rounded-xl border border-[#303030] px-4 py-2 text-neutral-300 transition hover:border-neutral-500 hover:text-white"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="rounded-xl border border-emerald-500/40 bg-emerald-500/20 px-4 py-2 text-emerald-300 transition hover:bg-emerald-500/30"
                >
                  Continuar
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

function AppShadowSecRoute() {
  const { shadowSecUnlocked, openShadowSecModal } = useOutletContext();

  return (
    <ShadowSecGuard unlocked={shadowSecUnlocked} onRequireAccess={openShadowSecModal}>
      <ShadowSec />
    </ShadowSecGuard>
  );
}

function LegacyAppRedirect({ to }) {
  const { isAuthenticated, isLoading, companyId } = useAuth();

  if (isLoading) {
    return null;
  }

  return <Navigate to={isAuthenticated && companyId ? to : `/login?reason=${SESSION_INVALID_REASON}`} replace />;
}

function AuthGate({ children }) {
  const { isAuthenticated, isLoading, companyId, isInvalid } = useAuth();

  if (isLoading) {
    return (
      <div className="min-h-screen bg-[#06070a] flex items-center justify-center text-neutral-400">
        Validando sessão...
      </div>
    );
  }

  if (isInvalid || !isAuthenticated || !companyId) {
    const reason = isInvalid || (isAuthenticated && !companyId) ? SESSION_INVALID_REASON : 'auth-required';
    return <Navigate to={`/login?reason=${reason}`} replace />;
  }

  return children;
}

function GuestGate({ children }) {
  const { isAuthenticated, isLoading, companyId } = useAuth();

  if (isLoading) {
    return (
      <div className="min-h-screen bg-[#06070a] flex items-center justify-center text-neutral-400">
        Carregando sessão...
      </div>
    );
  }

  if (isAuthenticated && companyId) {
    return <Navigate to={DASHBOARD_HOME} replace />;
  }

  return children;
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<GuestGate><LandingPage /></GuestGate>} />
      <Route path="/login" element={<GuestGate><Login /></GuestGate>} />
      <Route path="/signup" element={<GuestGate><Signup /></GuestGate>} />
      <Route path="/app" element={<AuthGate><AppShell /></AuthGate>}>
        <Route index element={<Dashboard />} />
        <Route path="dashboard" element={<Navigate to={DASHBOARD_HOME} replace />} />
        <Route path="appointments" element={<Appointments />} />
        <Route path="finance" element={<Finance />} />
        <Route path="financial" element={<Navigate to="/app/finance" replace />} />
        <Route path="reports" element={<Navigate to="/app/finance" replace />} />
        <Route path="leads" element={<Leads />} />
        <Route path="customers" element={<Navigate to="/app/leads" replace />} />
        <Route path="flows" element={<Flows />} />
        <Route path="settings" element={<Settings />} />
        <Route path="professionals" element={<Navigate to="/app/settings" replace />} />
        <Route path="services" element={<Navigate to="/app/settings" replace />} />
        <Route path="products" element={<Navigate to="/app/settings" replace />} />
        <Route path="database" element={<Database />} />
        <Route path="gallery" element={<Gallery />} />
        <Route path="admin/registration-requests" element={<RegistrationRequests />} />
        <Route path="shadowsec" element={<AppShadowSecRoute />} />
        <Route path="*" element={<Navigate to={DASHBOARD_HOME} replace />} />
      </Route>

      <Route path="/dashboard" element={<LegacyAppRedirect to={DASHBOARD_HOME} />} />
      <Route path="/appointments" element={<LegacyAppRedirect to="/app/appointments" />} />
      <Route path="/finance" element={<LegacyAppRedirect to="/app/finance" />} />
      <Route path="/financial" element={<LegacyAppRedirect to="/app/finance" />} />
      <Route path="/reports" element={<LegacyAppRedirect to="/app/finance" />} />
      <Route path="/leads" element={<LegacyAppRedirect to="/app/leads" />} />
      <Route path="/customers" element={<LegacyAppRedirect to="/app/leads" />} />
      <Route path="/flows" element={<LegacyAppRedirect to="/app/flows" />} />
      <Route path="/settings" element={<LegacyAppRedirect to="/app/settings" />} />
      <Route path="/professionals" element={<LegacyAppRedirect to="/app/settings" />} />
      <Route path="/services" element={<LegacyAppRedirect to="/app/settings" />} />
      <Route path="/products" element={<LegacyAppRedirect to="/app/settings" />} />
      <Route path="/database" element={<LegacyAppRedirect to="/app/database" />} />
      <Route path="/gallery" element={<LegacyAppRedirect to="/app/gallery" />} />
      <Route path="/registration-requests" element={<LegacyAppRedirect to="/app/admin/registration-requests" />} />
      <Route path="/shadowsec" element={<LegacyAppRedirect to="/app/shadowsec" />} />
      <Route path="*" element={<AuthFallbackRedirect />} />
    </Routes>
  );
}

function AuthFallbackRedirect() {
  const { isAuthenticated, isLoading, companyId } = useAuth();

  if (isLoading) {
    return null;
  }

  return <Navigate to={isAuthenticated && companyId ? DASHBOARD_HOME : '/'} replace />;
}
