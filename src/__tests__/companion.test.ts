import { describe, expect, it } from 'vitest';
import { computeLatencyBreakdown } from '../companion/types';
import { tuneOpusLowLatencySdp } from '../companion/webrtcCompanion';

describe('KANTOK Remote Monitor & Live Companion (Experimental)', () => {
  it('optimiza el SDP Opus para paquetes de baja latencia (minptime=10, ptime=10, cbr=1)', () => {
    const sampleSdp = [
      'v=0',
      'm=audio 9 UDP/TLS/RTP/SAVPF 111',
      'a=rtpmap:111 opus/48000/2',
      'a=fmtp:111 minptime=20;useinbandfec=1',
    ].join('\r\n');

    const tuned = tuneOpusLowLatencySdp(sampleSdp);
    expect(tuned).toContain('ptime=10');
    expect(tuned).toContain('cbr=1');
    expect(tuned).toContain('useinbandfec=0');
  });

  it('distingue latencia estimada Cableado vs Bluetooth y marca Bluetooth como no apto para vivo', () => {
    const wired = computeLatencyBreakdown({
      pcDspMs: 38.3,
      webrtcRttMs: 6.0,
      jitterBufferMs: 12.0,
      jitterMs: 1.4,
      packetsLost: 0,
      headphoneMode: 'wired',
    });
    const bt = computeLatencyBreakdown({
      pcDspMs: 38.3,
      webrtcRttMs: 6.0,
      jitterBufferMs: 12.0,
      jitterMs: 1.4,
      packetsLost: 0,
      headphoneMode: 'bluetooth',
    });

    expect(wired.estimatedOneWayWifiMs).toBe(3.0);
    expect(wired.estimatedTotalEndToEndMs).toBeCloseTo(65.3, 1);
    expect(wired.liveSuitability).toBe('unverified_wired');

    expect(bt.estimatedTotalEndToEndMs).toBeGreaterThan(220);
    expect(bt.liveSuitability).toBe('unsuitable_bluetooth');
  });
});
