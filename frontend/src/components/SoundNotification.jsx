import React, { useEffect, useState, useRef, useCallback } from 'react';
import { Volume2, VolumeX, Bell, MessageSquare, Calendar, Wifi, WifiOff } from 'lucide-react';
import { API_URL, getAuthToken } from '../api';

const SOUNDS = {
  NEW_LEAD: `${API_URL}/bot_assets/audio/message.mp3`,
  HUMAN_REQUEST: `${API_URL}/bot_assets/audio/message.mp3`,
  HUMAN_MESSAGE: `${API_URL}/bot_assets/audio/menssage.mp3`,
  NEW_APPOINTMENT: `${API_URL}/bot_assets/audio/agendamentos.mp3`
};

export default function SoundNotification() {
  const [isEnabled, setIsEnabled] = useState(() => {
    return localStorage.getItem('soundEnabled') === 'true';
  });
  const [lastEvent, setLastEvent] = useState(null);
  const [sseStatus, setSseStatus] = useState('connecting'); // 'connecting' | 'connected' | 'error'

  const eventSourceRef = useRef(null);
  const reconnectTimerRef = useRef(null);
  const reconnectDelay = useRef(1000); // começa com 1s, backoff exponencial

  // 🔊 Ref espelho: permite que handleEvent leia o valor ATUAL de isEnabled
  // sem sofrer de stale closure (o EventSource é criado uma única vez até reconexão).
  const isEnabledRef = useRef(isEnabled);
  useEffect(() => { isEnabledRef.current = isEnabled; }, [isEnabled]);

  const playSound = useCallback((type) => {
    const audioUrl = SOUNDS[type];
    if (!audioUrl) return;
    const audio = new Audio(audioUrl);
    audio.play().catch(err => console.warn('[AUDIO] Playback blocked by browser:', err));
  }, []);

  const handleEvent = useCallback((event) => {
    console.log('[SSE EVENT]', event);

    if (['NEW_LEAD', 'HUMAN_REQUEST', 'HUMAN_MESSAGE', 'NEW_APPOINTMENT'].includes(event.type)) {
      setLastEvent(event);
      if (isEnabledRef.current) {
        playSound(event.type);
      }
      // Auto-limpa a notificação visual após 12 segundos
      setTimeout(() => setLastEvent(null), 12000);
    }
  }, [playSound]);

  const connect = useCallback(() => {
    const token = getAuthToken();
    if (!token) return;

    // Fecha conexão anterior se houver
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
    }

    setSseStatus('connecting');
    const url = new URL(`${API_URL}/api/events/stream`);
    url.searchParams.append('token', token);

    const es = new EventSource(url.toString());
    eventSourceRef.current = es;

    es.onopen = () => {
      console.log('[SSE] Connected ✅');
      setSseStatus('connected');
      reconnectDelay.current = 1000; // reset backoff ao conectar com sucesso
    };

    es.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        // Ignora heartbeats e evento de conexão inicial
        if (data.type === 'CONNECTED') {
          setSseStatus('connected');
          return;
        }
        handleEvent(data);
      } catch (err) {
        console.error('[SSE] Error parsing event:', err);
      }
    };

    es.onerror = (err) => {
      console.warn('[SSE] Connection lost. Reconnecting in', reconnectDelay.current, 'ms...');
      setSseStatus('error');
      es.close();
      eventSourceRef.current = null;

      // Reconexão com backoff exponencial (máximo 30s)
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = setTimeout(() => {
        reconnectDelay.current = Math.min(reconnectDelay.current * 2, 30000);
        connect();
      }, reconnectDelay.current);
    };
  }, [handleEvent]);

  useEffect(() => {
    connect();
    return () => {
      clearTimeout(reconnectTimerRef.current);
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
      }
    };
  }, [connect]);

  return (
    <>
      <div className="fixed bottom-6 right-6 z-[100] flex items-center gap-2">
        {/* Indicador de status SSE */}
        <div
          className={`w-2 h-2 rounded-full transition-all ${sseStatus === 'connected' ? 'bg-emerald-400 shadow-lg shadow-emerald-400/50 animate-pulse' :
              sseStatus === 'connecting' ? 'bg-yellow-400 animate-pulse' :
                'bg-red-400'
            }`}
          title={sseStatus === 'connected' ? 'Notificações ativas' : sseStatus === 'connecting' ? 'Conectando...' : 'Sem conexão'}
        />
        <button
          onClick={() => {
            const newState = !isEnabled;
            setIsEnabled(newState);
            localStorage.setItem('soundEnabled', newState);
          }}
          className={`flex items-center gap-2 px-3 py-1.5 rounded-full border transition-all shadow-lg ${isEnabled
            ? 'bg-primary/20 border-primary/50 text-primary'
            : 'bg-white/5 border-white/10 text-textMuted'
            }`}
          title={isEnabled ? 'Som Ativado' : 'Som Desativado'}
        >
          {isEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
          <span className="text-[10px] font-bold uppercase tracking-wider">
            {isEnabled ? 'Som ON' : 'Som OFF'}
          </span>
        </button>
      </div>

      {lastEvent && (
        <div className="fixed bottom-20 right-6 z-[100] animate-in slide-in-from-right-10 duration-500">
          <div className={`p-4 rounded-2xl border shadow-2xl flex items-center gap-4 min-w-[320px] ${lastEvent.type === 'HUMAN_REQUEST'
              ? 'bg-red-500/20 border-red-500/40 text-red-100'
              : lastEvent.type === 'NEW_APPOINTMENT'
                ? 'bg-yellow-500/20 border-yellow-500/40 text-yellow-100'
                : 'bg-emerald-500/20 border-emerald-500/40 text-emerald-100'
            } backdrop-blur-md`}>
            <div className={`p-3 rounded-xl ${lastEvent.type === 'HUMAN_REQUEST' ? 'bg-red-500/30' :
                lastEvent.type === 'NEW_APPOINTMENT' ? 'bg-yellow-500/30' : 'bg-emerald-500/30'
              }`}>
              {lastEvent.type === 'HUMAN_REQUEST' ? <Bell className="w-6 h-6" /> :
                lastEvent.type === 'NEW_APPOINTMENT' ? <Calendar className="w-6 h-6" /> :
                  <MessageSquare className="w-6 h-6" />}
            </div>
            <div>
              <div className="text-xs font-bold uppercase tracking-widest opacity-70 mb-1">
                {lastEvent.type === 'HUMAN_REQUEST' ? 'Atendente Humano 🔥' :
                  lastEvent.type === 'HUMAN_MESSAGE' ? 'Novo Recado Recebido! 📝' :
                    lastEvent.type === 'NEW_APPOINTMENT' ? 'Novo Agendamento! ✂️' : 'Novo Lead Captado 🚀'}
              </div>
              <div className="font-bold text-lg">{lastEvent.data?.nome || lastEvent.data?.cliente || 'Cliente Anônimo'}</div>
              <div className="text-sm opacity-80">
                {lastEvent.type === 'NEW_APPOINTMENT' ? `${lastEvent.data?.servico} - ${lastEvent.data?.hora}` :
                  lastEvent.type === 'HUMAN_MESSAGE' ? lastEvent.data?.recado : lastEvent.data?.telefone}
              </div>
            </div>
            <button onClick={() => setLastEvent(null)} className="ml-auto p-1 hover:bg-white/10 rounded-lg">
              <span className="text-xl">&times;</span>
            </button>
          </div>
        </div>
      )}
    </>
  );
}
