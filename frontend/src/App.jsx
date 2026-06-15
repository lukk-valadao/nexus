import { useEffect, useState } from 'react';
import { Routes, Route, useLocation, useNavigate } from 'react-router-dom';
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
import { getCurrentUser } from './api';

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

export default function App() {
  const user = getCurrentUser();
  const location = useLocation();
  const navigate = useNavigate();
  const isLoginPage = window.location.pathname === '/login';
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

  if (!user && !isLoginPage) {
    window.location.href = '/login';
    return null;
  }

  if (isLoginPage) {
    return <Login />;
  }

  const openShadowSecModal = () => {
    setShowShadowSecModal(true);
  };

  const closeShadowSecModal = () => {
    setShowShadowSecModal(false);
    if (location.pathname === '/shadowsec' && !shadowSecUnlocked) {
      navigate('/', { replace: true });
    }
  };

  const handleShadowSecUnlock = (event) => {
    event.preventDefault();

    setShadowSecUnlocked(true);
    setShowShadowSecModal(false);
    navigate('/shadowsec');
  };

  return (
    <div className="flex min-h-screen bg-black">
      <SoundNotification />
      <Sidebar />
      <main className="flex-1 p-8 overflow-y-auto">
        <div className="mb-6 flex justify-end">
          <button
            type="button"
            onClick={openShadowSecModal}
            title="Area de Seguranca"
            className="inline-flex items-center justify-center p-2.5 rounded-xl border border-[#262626] bg-[#111111] text-neutral-300 hover:text-emerald-400 hover:border-emerald-500/40 transition-all duration-200"
          >
            <Shield className="w-5 h-5" />
          </button>
        </div>
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/appointments" element={<Appointments />} />
          <Route path="/finance" element={<Finance />} />
          <Route path="/leads" element={<Leads />} />
          <Route path="/flows" element={<Flows />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/database" element={<Database />} />
          <Route path="/gallery" element={<Gallery />} />
          <Route
            path="/shadowsec"
            element={(
              <ShadowSecGuard unlocked={shadowSecUnlocked} onRequireAccess={openShadowSecModal}>
                <ShadowSec />
              </ShadowSecGuard>
            )}
          />
          <Route path="/login" element={<Login />} />
        </Routes>
      </main>

      {showShadowSecModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-3xl border border-[#262626] bg-[#111111] p-6 shadow-2xl space-y-5">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-[10px] text-neutral-400 uppercase tracking-[0.2em] font-black">Area restrita de seguranca</p>
                <h3 className="text-lg font-bold text-white mt-1">Acesso ao ShadowSec</h3>
              </div>
              <button
                type="button"
                onClick={closeShadowSecModal}
                className="text-neutral-400 hover:text-white text-xl leading-none px-2"
                aria-label="Fechar"
              >
                x
              </button>
            </div>

            <form onSubmit={handleShadowSecUnlock} className="space-y-4">
              <p className="text-sm text-neutral-300 leading-relaxed">
                O acesso ao ShadowSec agora reutiliza a sua sessao autenticada do painel e nao depende mais de senha embutida no frontend.
              </p>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={closeShadowSecModal}
                  className="px-4 py-2 rounded-xl border border-[#303030] text-neutral-300 hover:text-white hover:border-neutral-500 transition"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/30 transition"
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
