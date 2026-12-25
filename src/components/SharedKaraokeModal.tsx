import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  ListMusic,
  Play,
  Power,
  QrCode,
  Radio,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Trash2,
  UserX,
  Wifi,
  X,
  AlertTriangle,
} from 'lucide-react';
import type { CompanionBridgeSession } from '../companion/types';
import type { SharedGuestDevice, SharedQueueItem } from '../companion/sharedSessionClient';

interface SharedKaraokeModalProps {
  open: boolean;
  bridgeAvailable: boolean;
  bridgeLanIp: string | null;
  session: CompanionBridgeSession | null;
  rtcState: string;
  queue: SharedQueueItem[];
  guests: SharedGuestDevice[];
  errorMsg: string | null;
  onClose: () => void;
  onCheckBridge: () => void;
  onStartSession: () => void;
  onStopSession: () => void;
  onPlayNextInQueue: () => void;
  onRemoveQueueItem: (queueItemId: string) => void;
  onRevokeGuest: (guestId?: string, all?: boolean) => void;
}

function formatDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '';
  const s = Math.round(sec);
  return `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, '0')}`;
}

export function SharedKaraokeModal({
  open,
  bridgeAvailable,
  bridgeLanIp,
  session,
  rtcState,
  queue,
  guests,
  errorMsg,
  onClose,
  onCheckBridge,
  onStartSession,
  onStopSession,
  onPlayNextInQueue,
  onRemoveQueueItem,
  onRevokeGuest,
}: SharedKaraokeModalProps) {
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [remainingSec, setRemainingSec] = useState<number>(0);

  useEffect(() => {
    if (!session?.qrUrl) {
      setQrDataUrl(null);
      return;
    }
    let cancelled = false;
    void QRCode.toDataURL(session.qrUrl, {
      width: 224,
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

  const activeGuests = guests.filter((g) => !g.revoked);
  const formatRem = `${Math.floor(remainingSec / 60)}:${(remainingSec % 60).toString().padStart(2, '0')}`;

  return (
    <div
      className="k-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Sesión QR de Karaoke Compartido"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="k-modal" style={{ maxWidth: 560, maxHeight: '90vh', overflowY: 'auto' }}>
        <div className="k-modal-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <QrCode size={19} color="#FFB343" />
            <h2>Sesión QR · Karaoke compartido</h2>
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
          Un único QR permite a tus invitados en el mismo Wi-Fi explorar la biblioteca de esta
          sesión, agregar canciones a la cola, ver las letras sincronizadas y usar el monitor
          personal sin instalar apps ni crear cuentas. Tú conservas el control total del sonido.
        </div>

        {errorMsg && (
          <div className="kantok-pill-notice warn" role="alert">
            <AlertTriangle size={14} />
            <span>{errorMsg}</span>
          </div>
        )}

        {!bridgeAvailable && !session ? (
          <div className="k-settings-section">
            <div className="k-settings-row">
              <div>
                <div className="k-settings-label">Servicio local de sesión QR no detectado</div>
                <div className="k-settings-sub" style={{ marginTop: 4 }}>
                  Inicia el puente local de KANTOK en esta computadora para compartir sesiones en tu
                  Wi-Fi.
                </div>
              </div>
              <button type="button" className="k-btn" onClick={onCheckBridge}>
                <RefreshCw size={14} />
                Reintentar
              </button>
            </div>
          </div>
        ) : !session ? (
          <div className="k-settings-section">
            <div className="k-settings-row">
              <div>
                <div className="k-settings-label">Listo para compartir en tu Wi-Fi local</div>
                <div className="k-settings-sub">
                  Red local: <strong>{bridgeLanIp ?? 'Wi-Fi local'}</strong> · Privado (nunca en
                  Internet)
                </div>
              </div>
              <button type="button" className="k-btn k-btn-amber" onClick={onStartSession}>
                <Wifi size={15} />
                Crear QR de sesión
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* QR único de autorización inmediata */}
            <div
              className="k-settings-section"
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: 18,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {qrDataUrl && (
                <div
                  style={{
                    background: '#F5F6F8',
                    padding: 10,
                    borderRadius: 14,
                    display: 'inline-flex',
                  }}
                >
                  <img
                    src={qrDataUrl}
                    alt="Código QR para unirse a la sesión KANTOK"
                    width={196}
                    height={196}
                    style={{ display: 'block', borderRadius: 6 }}
                  />
                </div>
              )}

              <div style={{ flex: '1 1 220px', display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 600 }}>
                  <ShieldCheck size={16} color="#4ADE80" />
                  <span>Escanea desde Android o iOS</span>
                </div>
                <div className="k-settings-sub" style={{ lineHeight: 1.45 }}>
                  La autorización está integrada en el QR temporal (vigente{' '}
                  <strong>{formatRem}</strong>). Los dispositivos autorizados se recuerdan
                  automáticamente mientras dure la sesión.
                </div>

                {rtcState === 'connected' && (
                  <div
                    className="kantok-pill-notice"
                    style={{ justifyContent: 'flex-start', borderColor: 'rgba(74,222,128,0.35)' }}
                  >
                    <Radio size={14} color="#4ADE80" />
                    <span>Monitor personal inalámbrico activo</span>
                  </div>
                )}

                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
                  <button type="button" className="k-btn" onClick={onStartSession}>
                    <RefreshCw size={14} />
                    Renovar QR
                  </button>
                  <button
                    type="button"
                    className="k-btn k-btn-ghost"
                    style={{ color: '#FCA5A5' }}
                    onClick={onStopSession}
                  >
                    <Power size={14} />
                    Finalizar sesión
                  </button>
                </div>
              </div>
            </div>

            {/* Cola de karaoke en vivo (Host conserva el control) */}
            <div className="k-settings-section">
              <div className="k-settings-row" style={{ marginBottom: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <ListMusic size={16} color="#FFB343" />
                  <span className="k-settings-label">Cola de karaoke ({queue.length})</span>
                </div>
                {queue.length > 0 && (
                  <button
                    type="button"
                    className="k-btn k-btn-amber"
                    style={{ padding: '6px 12px', fontSize: '0.8rem' }}
                    onClick={onPlayNextInQueue}
                  >
                    <Play size={13} fill="currentColor" />
                    Cantar siguiente
                  </button>
                )}
              </div>

              {queue.length === 0 ? (
                <div className="k-settings-sub">
                  Aún no hay canciones en la cola. Cuando un invitado elija una canción desde su
                  teléfono aparecerá aquí.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {queue.map((item, idx) => (
                    <div
                      key={item.queueItemId}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 10,
                        padding: '8px 10px',
                        borderRadius: 10,
                        background: '#16171a',
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div
                          style={{
                            fontWeight: 600,
                            fontSize: '0.88rem',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {idx + 1}. {item.title}
                        </div>
                        <div style={{ fontSize: '0.76rem', color: '#a1a5b0' }}>
                          {item.artist}
                          {item.durationSec > 0 ? ` · ${formatDuration(item.durationSec)}` : ''} ·{' '}
                          {item.requestedBy}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="k-btn k-btn-ghost"
                        style={{ padding: 6 }}
                        onClick={() => onRemoveQueueItem(item.queueItemId)}
                        title="Quitar de la cola"
                        aria-label={`Quitar ${item.title}`}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Invitados conectados / autorizados con revocación inmediata */}
            <div className="k-settings-section">
              <div className="k-settings-row" style={{ marginBottom: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Smartphone size={15} color="#FFB343" />
                  <span className="k-settings-label">
                    Dispositivos autorizados ({activeGuests.length})
                  </span>
                </div>
                {activeGuests.length > 0 && (
                  <button
                    type="button"
                    className="k-btn k-btn-ghost"
                    style={{ fontSize: '0.76rem', color: '#FCA5A5' }}
                    onClick={() => onRevokeGuest(undefined, true)}
                  >
                    Revocar todos
                  </button>
                )}
              </div>

              {activeGuests.length === 0 ? (
                <div className="k-settings-sub">Ningún teléfono conectado todavía.</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {activeGuests.map((g) => (
                    <div
                      key={g.guestId}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '7px 10px',
                        borderRadius: 10,
                        background: '#16171a',
                        fontSize: '0.82rem',
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 600 }}>{g.deviceLabel}</div>
                        <div style={{ fontSize: '0.74rem', color: '#a1a5b0' }}>{g.clientIp}</div>
                      </div>
                      <button
                        type="button"
                        className="k-btn k-btn-ghost"
                        style={{ color: '#FCA5A5', fontSize: '0.76rem', padding: '5px 8px' }}
                        onClick={() => onRevokeGuest(g.guestId, false)}
                      >
                        <UserX size={13} />
                        Revocar
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
