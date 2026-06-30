import { useState } from 'react';
import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Link } from 'react-router-dom';
import { Lock, User, AlertCircle, RefreshCw } from 'lucide-react';
import { DASHBOARD_HOME } from '../api';
import { useAuth } from '../auth/AuthContext';

export default function Login() {
  const location = useLocation();
  const navigate = useNavigate();
  const { login } = useAuth();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const reason = params.get('reason');

    if (reason === 'session-invalid') {
      setError('Sessão inválida ou expirada. Faça login novamente.');
      return;
    }

    if (reason === 'auth-required') {
      setError('Faça login para acessar o painel administrativo.');
    }
  }, [location.search]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!identifier || !password) {
      setError('Por favor, preencha todos os campos.');
      return;
    }

    setLoading(true);
    setError('');

    try {
      await login(identifier, password);
      navigate(DASHBOARD_HOME, { replace: true });
    } catch (err) {
      setError(err.message);
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-[#06070a] flex items-center justify-center p-4 overflow-hidden">
      {/* Background Decorativo */}
      <div className="absolute top-[-10%] left-[-10%] w-[40%] h-[40%] bg-primary/20 rounded-full blur-[120px] animate-pulse" />
      <div className="absolute bottom-[-10%] right-[-10%] w-[40%] h-[40%] bg-violet-500/10 rounded-full blur-[120px] animate-pulse delay-700" />
      
      <div className="w-full max-w-md relative animate-in fade-in zoom-in duration-500">
        <div className="glass-panel p-10 rounded-[3rem] border border-white/5 shadow-2xl relative z-10 space-y-8 backdrop-blur-2xl">
          <header className="text-center space-y-4">
            <div className="w-20 h-20 bg-primary/10 rounded-3xl flex items-center justify-center mx-auto border border-primary/20 shadow-[0_0_30px_rgba(16,185,129,0.1)]">
              <Lock className="w-10 h-10 text-primary" />
            </div>
            <div>
              <h1 className="text-3xl font-black text-white uppercase tracking-tighter italic">Nexus <span className="text-primary">Admin</span></h1>
              <p className="text-textMuted text-xs font-bold uppercase tracking-widest mt-1">Acesso Restrito ao Sistema</p>
            </div>
          </header>

          <form onSubmit={handleSubmit} className="space-y-6">
            <div className="space-y-4">
              <div className="space-y-2 group">
                <label className="text-[10px] font-black text-textMuted uppercase tracking-widest px-1 group-focus-within:text-primary transition-colors">E-mail ou Usuário</label>
                <div className="relative">
                  <User className="absolute left-5 top-1/2 -translate-y-1/2 w-4 h-4 text-textMuted group-focus-within:text-primary transition-colors" />
                  <input
                    type="text"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="admin@exemplo.com"
                    className="w-full bg-black/40 border border-white/5 rounded-2xl pl-12 pr-6 py-4 focus:outline-none focus:border-primary/50 text-white text-sm transition-all focus:shadow-[0_0_20px_rgba(16,185,129,0.05)]"
                    required
                  />
                </div>
              </div>

              <div className="space-y-2 group">
                <label className="text-[10px] font-black text-textMuted uppercase tracking-widest px-1 group-focus-within:text-primary transition-colors">Senha de Acesso</label>
                <div className="relative">
                  <Lock className="absolute left-5 top-1/2 -translate-y-1/2 w-4 h-4 text-textMuted group-focus-within:text-primary transition-colors" />
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full bg-black/40 border border-white/5 rounded-2xl pl-12 pr-6 py-4 focus:outline-none focus:border-primary/50 text-white text-sm transition-all focus:shadow-[0_0_20_rgba(16,185,129,0.05)]"
                    required
                  />
                </div>
              </div>
            </div>

            {error && (
              <div className="flex items-center gap-3 p-4 bg-red-500/10 border border-red-500/20 rounded-2xl animate-in shake duration-300">
                <AlertCircle className="w-5 h-5 text-red-500 shrink-0" />
                <p className="text-[10px] text-red-400 font-bold uppercase tracking-tight leading-tight">{error}</p>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-primary hover:bg-primary-hover text-secondary font-black py-4 rounded-2xl shadow-xl shadow-primary/20 transition-all hover:scale-[1.02] active:scale-95 flex items-center justify-center gap-2 uppercase tracking-widest text-sm"
            >
              {loading ? (
                <>
                  <RefreshCw className="w-5 h-5 animate-spin" />
                  Autenticando...
                </>
              ) : (
                'Entrar no Sistema'
              )}
            </button>
          </form>

          <footer className="pt-4 text-center">
            <p className="text-[10px] text-textMuted font-bold uppercase tracking-[0.2em]">Nexus Modular v2.3.9</p>
            <div className="mt-4 flex items-center justify-center gap-3 text-[10px] font-bold uppercase tracking-[0.2em] text-neutral-500">
              <Link to="/" className="hover:text-white transition-colors">Landing</Link>
              <span className="text-neutral-700">•</span>
              <Link to="/signup" className="hover:text-primary transition-colors">Criar Conta</Link>
            </div>
          </footer>
        </div>
      </div>
    </div>
  );
}
