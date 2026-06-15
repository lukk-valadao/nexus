import { useEffect, useRef, useState } from 'react';
import { API_URL, getAuthToken } from '../../../api';

export function useSecurityStream(onSecurityEvent) {
  const [status, setStatus] = useState('connecting');
  const eventSourceRef = useRef(null);

  useEffect(() => {
    const token = getAuthToken();
    if (!token) {
      setStatus('disabled');
      return undefined;
    }

    const url = new URL(`${API_URL}/api/events/stream`);
    url.searchParams.append('token', token);

    const eventSource = new EventSource(url.toString());
    eventSourceRef.current = eventSource;

    eventSource.onopen = () => setStatus('connected');
    eventSource.onmessage = (message) => {
      try {
        const payload = JSON.parse(message.data);
        if (payload.type === 'CONNECTED') {
          setStatus('connected');
          return;
        }
        if (payload.type === 'SHADOWSEC_EVENT' && payload.data) {
          onSecurityEvent(payload.data);
        }
      } catch (error) {
        console.error('[ShadowSec] stream parse failed:', error);
      }
    };
    eventSource.onerror = () => {
      setStatus('error');
    };

    return () => {
      eventSource.close();
      eventSourceRef.current = null;
    };
  }, [onSecurityEvent]);

  return { status };
}
