import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  Radio,
  ShieldCheck,
  Smartphone,
  Wifi,
  AlertTriangle,
  Check,
  X,
  Power,
  RefreshCw,
} from 'lucide-react';
import type {
  CompanionBridgeSession,
  CompanionLatencyBreakdown,
  CompanionPendingClient,
} from '../companion/types';

interface RemoteMonitorModalProps {
  open: boolean;
  bridgeAvailable: boolean;
  bridgeLanIp: string | null;
  session: CompanionBridgeSession | null;
  sessionStatus: string;
  rtcState: string;
  pendingClient: CompanionPendingClient | null;
  latencyBreakdown: CompanionLatencyBreakdown;
  errorMsg: string | null;
  onClose: () => void;
  onCheckBridge: () => void;
  onStartSession: () => void;
  onStopSession: () => void;
  onAuthorizeClient: (allow: boolean) => void;
}

export function RemoteMonitorModal({
  open,
  bridgeAvailable,
  bridgeLanIp,
  session,
  sessionStatus,
  rtcState,
  pendingClient,
  latencyBreakdown,
  errorMsg,
  onClose,
  onCheckBridge,
  onStartSession,
  onStopSession,
  onAuthorizeClient,
}: RemoteMonitorModalProps) {
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [remainingSec, setRemainingSec] = useState<number>(0);

  useEffect(() => {
    if (!session?.qrUrl) {
      setQrDataUrl(null);
      return;
    }
    let cancelled = false;
    void QRCode.toDataURL(session.qrUrl, {
      width: 210,
      margin: 2,
      color: { dark: '#101113', light: '#F5F6F8' },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [session?.qrUrl]);

  useEffect(() => {
    if (!session) {
      setRemainingSec(0);
      return;
    }
    const update = () => {
      setRemainingSec(Math.max(0, Math.round((session.expiresAtEpochMs - Date.now()) / 1000)));
    };
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [session]);

  if (!open) return null;

  const isConnected = rtcState === 'connected';
  const formatRem = `${Math.floor(remainingSec / 60)}:${(remainingSec % 60).toString().padStart(2, '0')}`;

  return (
    <div
      className="k-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="KANTOK Remote Monitor"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="k-modal" style={{ maxWidth: 560 }}>
        <div className="k-modal-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Radio size={19} color="#FFB343" />
            <h2>Remote Monitor &amp; Live Companion</h2>
            <span className="kantok-alpha">Experimental</span>
          </div>
          <button
            type="button"
            className="k-btn k-btn-ghost"
            onClick={onClose}
            aria-label="Cerrar"
          >
            <X size={18} />
          </button>
        </div>

        <div className="k-settings-sub" style={{ lineHeight: 1.5 }}>
          Monitorización personal inalámbrica vía WebRTC P2P en tu red Wi-Fi local (sin servidores
          externos). La salida principal (Focusrite / monitores externos) mantiene activa la
          protección anti-acople.
        </div>

        {errorMsg && (
          <div className="kantok-pill-notice warn" role="alert">
            <AlertTriangle size={14} />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Estado del puente LAN */}
        {!bridgeAvailable && !session ? (
          <div className="k-settings-section">
            <div className="k-settings-row">
              <div>
                <div className="k-settings-label">Puente LAN no detectado (127.0.0.1:47892)</div>
                <div className="k-settings-sub" style={{ marginTop: 4 }}>
                  Inicia el puente experimental local en esta PC:
                </div>
              </div>
              <button type="button" className="k-btn" onClick={onCheckBridge}>
                <RefreshCw size={14} />
                Reintentar
              </button>
            </div>
            <code
              style={{
                display: 'block',
                fontSize: '0.76rem',
                padding: '8px 10px',
                borderRadius: 8,
                background: '#16171a',
                color: '#FFB343',
                overflowX: 'auto',
              }}
            >
              music-engine\.venv\Scripts\python.exe music-engine\run_live_companion_bridge.py
            </code>
          </div>
        ) : !session ? (
          <div className="k-settings-section">
            <div className="k-settings-row">
              <div>
                <div className="k-settings-label">Puente LAN listo</div>
                <div className="k-settings-sub">
                  Wi-Fi local detectado: <strong>{bridgeLanIp ?? '127.0.0.1'}</strong> · Solo red
                  privada RFC-1918
                </div>
              </div>
              <button type="button" className="k-btn k-btn-amber" onClick={onStartSession}>
                <Wifi size={15} />
                Iniciar sesión QR
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Autorización explícita cuando un teléfono escanea el QR */}
            {sessionStatus === 'pending_approval' && pendingClient && (
              <div className="k-pairing-bar" role="alert">
                <div className="k-pairing-info">
                  <Smartphone size={17} color="#FFB343" />
                  <div>
                    <div>¿Autorizar teléfono como monitor personal?</div>
                    <div style={{ fontSize: '0.76rem', color: '#a1a5b0', fontWeight: 400 }}>
                      {pendingClient.deviceLabel} · IP {pendingClient.clientIp}
                    </div>
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className="k-btn k-btn-amber"
                    onClick={() => onAuthorizeClient(true)}
                  >
                    <Check size={15} />
                    Autorizar
                  </button>
                  <button
                    type="button"
                    className="k-btn"
                    onClick={() => onAuthorizeClient(false)}
                  >
                    <X size={15} />
                    Rechazar
                  </button>
                </div>
              </div>
            )}

            {/* QR temporal (5 min) */}
            {!isConnected && (
              <div
                className="k-settings-section"
                style={{ alignItems: 'center', textAlign: 'center', gap: 12 }}
              >
                {qrDataUrl && (
                  <img
                    src={qrDataUrl}
                    alt="Código QR temporal de emparejamiento KANTOK"
                    style={{ width: 196, height: 196, borderRadius: 12 }}
                  />
                )}
                <div className="k-settings-sub">
                  Escanea con Android o iPhone en el mismo Wi-Fi · Expira en{' '}
                  <strong style={{ color: '#FFB343' }}>{formatRem}</strong>
                </div>
                <div
                  style={{
                    fontSize: '0.74rem',
                    color: '#a1a5b0',
                    wordBreak: 'break-all',
                    background: '#16171a',
                    padding: '6px 10px',
                    borderRadius: 8,
                    width: '100%',
                  }}
                >
                  {session.qrUrl}
                </div>
                <div style={{ fontSize: '0.76rem', color: '#a1a5b0' }}>
                  PIN temporal: <strong style={{ color: '#f5f6f8' }}>{session.pin}</strong> ·
                  Estado: <strong>{sessionStatus}</strong>
                </div>
              </div>
            )}

            {/* Telemetría real cuando está conectado */}
            {isConnected && (
              <div className="k-settings-section">
                <div className="k-settings-row">
                  <span className="k-engine-badge">
                    <span className="k-engine-dot" />
                    WebRTC LAN conectado (P2P)
                  </span>
                  <span style={{ fontSize: '0.78rem', color: '#a1a5b0' }}>
                    {pendingClient?.deviceLabel ?? 'Teléfono'} ·{' '}
                    {latencyBreakdown.headphoneMode === 'bluetooth'
                      ? 'Bluetooth (alta latencia)'
                      : 'Auriculares cableados'}
                  </span>
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                    gap: 8,
                    fontSize: '0.8rem',
                  }}
                >
                  <div style={{ padding: 10, borderRadius: 10, background: '#16171a' }}>
                    <div style={{ color: '#666a75', fontSize: '0.72rem' }}>DSP PC (TD-PSOLA)</div>
                    <strong>{latencyBreakdown.pcDspMs} ms</strong>
                  </div>
                  <div style={{ padding: 10, borderRadius: 10, background: '#16171a' }}>
                    <div style={{ color: '#666a75', fontSize: '0.72rem' }}>
                      WebRTC RTT / Wi-Fi 1-way
                    </div>
                    <strong>
                      {latencyBreakdown.webrtcRttMs !== null
                        ? `${latencyBreakdown.webrtcRttMs} ms (~${latencyBreakdown.estimatedOneWayWifiMs} ms)`
                        : 'Midiendo…'}
                    </strong>
                  </div>
                  <div style={{ padding: 10, borderRadius: 10, background: '#16171a' }}>
                    <div style={{ color: '#666a75', fontSize: '0.72rem' }}>
                      Jitter Buffer / Pérdida
                    </div>
                    <strong>
                      {latencyBreakdown.jitterBufferMs !== null
                        ? `${latencyBreakdown.jitterBufferMs} ms`
                        : '—'}{' '}
                      · {latencyBreakdown.packetsLost} pkt
                    </strong>
                  </div>
                  <div style={{ padding: 10, borderRadius: 10, background: '#16171a' }}>
                    <div style={{ color: '#666a75', fontSize: '0.72rem' }}>
                      Total est. ({latencyBreakdown.headphoneMode})
                    </div>
                    <strong
                      style={{
                        color:
                          latencyBreakdown.headphoneMode === 'bluetooth' ? '#f87171' : '#FFB343',
                      }}
                    >
                      {latencyBreakdown.estimatedTotalEndToEndMs !== null
                        ? `~${latencyBreakdown.estimatedTotalEndToEndMs} ms`
                        : 'Midiendo…'}
                    </strong>
                  </div>
                </div>

                <div className="k-settings-sub" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <ShieldCheck size={14} color="#FFB343" />
                  <span>
                    {latencyBreakdown.liveSuitability === 'unsuitable_bluetooth'
                      ? 'Bluetooth añade ~120–250 ms: no apto para canto en vivo. Usa auriculares cableados en el teléfono.'
                      : 'Módulo experimental: validar latencia acústica y estabilidad en hardware real antes de presentaciones en vivo.'}
                  </span>
                </div>
              </div>
            )}

            <div className="k-settings-row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="k-btn" onClick={onStopSession}>
                <Power size={15} />
                Finalizar sesión inalámbrica
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
