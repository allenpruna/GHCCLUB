import type { VoicePeer } from "./api";

/** WebRTC mesh voice: each pair of participants gets a direct RTCPeerConnection.
 *  Signaling rides the existing WebSocket hub (server forwards offer/answer/ICE only
 *  to peers sharing the voice room). Fine for a small private club; swap in a SFU
 *  (LiveKit/mediasoup) behind the same signaling verbs if rooms grow large. */
type Send = (msg: any) => void;

interface Peer { pc: RTCPeerConnection; audio: HTMLAudioElement; userId: string; statsTimer?: number }
interface LevelWatch { analyser: AnalyserNode; source: MediaStreamAudioSourceNode; lastLoud: number; speaking: boolean }

export const MIC_PROCESSING = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };

export class VoiceManager {
  localStream: MediaStream | null = null;
  peers = new Map<string, Peer>();
  muted = false;
  deafened = false;
  speakerId: string | undefined;
  onPeers?: (peers: VoicePeer[]) => void;
  onSpeaking?: (userId: string, speaking: boolean) => void;
  private ctx: AudioContext | null = null;
  private watches = new Map<string, LevelWatch>();
  private levelRaf: number | undefined;
  private send: Send;
  private myId: string;
  private container: HTMLDivElement;

  constructor(send: Send, myId: string, container: HTMLDivElement) { this.send = send; this.myId = myId; this.container = container; }

  private async captureMic(micDeviceId?: string): Promise<MediaStream> {
    if (!navigator.mediaDevices?.getUserMedia) throw new DOMException("Microphone API is not available in this browser context (HTTPS or localhost required).", "NotSupportedError");
    const hiFi: MediaTrackConstraints = { ...MIC_PROCESSING, sampleRate: 48000, channelCount: 1 };
    const attempts: MediaTrackConstraints[] = [
      micDeviceId ? { deviceId: { exact: micDeviceId }, ...hiFi } : hiFi,
      micDeviceId ? { deviceId: { exact: micDeviceId }, ...MIC_PROCESSING } : { ...MIC_PROCESSING },
      { ...MIC_PROCESSING },
    ];
    let lastErr: any = null;
    for (const audio of attempts) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio, video: false });
        console.info("[voice] mic track settings", stream.getAudioTracks()[0]?.getSettings());
        return stream;
      } catch (e: any) {
        lastErr = e;
        if (e?.name !== "OverconstrainedError" && e?.name !== "NotFoundError") throw e;
      }
    }
    throw lastErr;
  }

  async start(channelId: string, micDeviceId?: string): Promise<MediaStream> {
    if (!this.localStream) {
      this.localStream = await this.captureMic(micDeviceId);
      this.watch(this.myId, this.localStream);
    }
    this.send({ type: "voice_join", channelId });
    return this.localStream;
  }

  setMuted(m: boolean) {
    this.muted = m;
    this.localStream?.getAudioTracks().forEach((t) => (t.enabled = !m));
    this.send({ type: "voice_state", muted: m, deafened: this.deafened });
  }
  setDeafened(d: boolean) {
    this.deafened = d;
    if (d) this.setMuted(true);
    for (const p of this.peers.values()) p.audio.muted = d;
    this.send({ type: "voice_state", muted: this.muted, deafened: d });
  }
  async setSpeaker(id: string) {
    this.speakerId = id;
    for (const p of this.peers.values()) { try { await (p.audio as any).setSinkId?.(id); } catch {} }
  }
  async switchMic(deviceId: string) {
    if (!this.localStream) return;
    const ns = await this.captureMic(deviceId);
    const track = ns.getAudioTracks()[0];
    const sender = [...this.peers.values()].flatMap((p) => p.pc.getSenders().filter((s) => s.track?.kind === "audio"));
    for (const s of sender) await s.replaceTrack(track);
    this.localStream.getTracks().forEach((t) => t.stop());
    this.localStream = ns;
    this.unwatch(this.myId);
    this.watch(this.myId, ns);
    this.setMuted(this.muted);
  }

  /** Ensure connections to all listed peers (smaller userId offers to avoid glare). */
  syncPeers(peers: VoicePeer[]) {
    for (const peer of peers) {
      if (peer.userId === this.myId || this.peers.has(peer.userId)) continue;
      void this.connect(peer.userId, this.myId < peer.userId);
    }
    for (const id of [...this.peers.keys()]) if (!peers.some((p) => p.userId === id)) this.dropPeer(id);
  }

  private async connect(userId: string, initiator: boolean) {
    const pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.l.google.com:19302" }, { urls: "stun:stun1.l.google.com:19302" }] });
    const audio = document.createElement("audio");
    audio.autoplay = true; audio.muted = this.deafened;
    if (this.speakerId) { try { await (audio as any).setSinkId(this.speakerId); } catch {} }
    this.container.appendChild(audio);
    this.peers.set(userId, { pc, audio, userId });
    this.localStream?.getAudioTracks().forEach((t) => pc.addTrack(t, this.localStream!));
    try {
      const sender = pc.getSenders().find((s) => s.track?.kind === "audio");
      if (sender) {
        const transceiver: any = pc.getTransceivers().find((t) => t.sender === sender);
        const opus = RTCRtpSender.getCapabilities?.("audio")?.codecs?.filter((c) => c.mimeType === "audio/opus");
        if (transceiver?.setCodecPreferences && opus?.length) transceiver.setCodecPreferences(opus);
        const params = sender.getParameters();
        if (!params.encodings?.length) params.encodings = [{} as RTCRtpEncodingParameters];
        params.encodings[0].maxBitrate = 128000;
        (params as any).degradationPreference = "maintain-quality";
        await sender.setParameters(params);
      }
    } catch { }
    pc.ontrack = (e) => { audio.srcObject = e.streams[0]; if (e.streams[0]) this.watch(userId, e.streams[0]); };
    pc.onicecandidate = (e) => { if (e.candidate) this.send({ type: "signal", toUserId: userId, kind: "ice", candidate: e.candidate.toJSON() }); };
    pc.onconnectionstatechange = () => { if (pc.connectionState === "failed" || pc.connectionState === "closed") this.dropPeer(userId); };
    const peer = this.peers.get(userId);
    if (peer) {
      peer.statsTimer = window.setInterval(async () => {
        if (pc.connectionState === "closed" || pc.connectionState === "failed") return;
        try {
          const stats = await pc.getStats();
          let inbound: any, pair: any;
          const candidates = new Map<string, any>();
          stats.forEach((s: any) => {
            if (s.type === "inbound-rtp" && s.kind === "audio") inbound = s;
            else if (s.type === "candidate-pair" && s.nominated) pair = s;
            else if (s.type === "local-candidate" || s.type === "remote-candidate") candidates.set(s.id, s);
          });
          const lc = pair ? candidates.get(pair.localCandidateId) : undefined;
          const rc = pair ? candidates.get(pair.remoteCandidateId) : undefined;
          console.info(`[voice] peer ${userId.slice(0, 8)} recv`, {
            packetsLost: inbound?.packetsLost,
            packetsReceived: inbound?.packetsReceived,
            jitterMs: inbound && typeof inbound.jitter === "number" ? Math.round(inbound.jitter * 1000) : undefined,
            decoder: inbound?.decoderImplementation,
            local: lc ? `${lc.candidateType}/${lc.protocol}` : undefined,
            remote: rc ? `${rc.candidateType}/${rc.protocol}` : undefined,
          });
        } catch { }
      }, 5000);
    }
    if (initiator) {
      const offer = await pc.createOffer(); await pc.setLocalDescription(offer);
      this.send({ type: "signal", toUserId: userId, kind: "offer", sdp: pc.localDescription });
    }
  }

  async handleSignal(fromUserId: string, msg: any) {
    let peer = this.peers.get(fromUserId);
    if (!peer) { await this.connect(fromUserId, false); peer = this.peers.get(fromUserId)!; }
    if (msg.kind === "offer") {
      await peer.pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
      const ans = await peer.pc.createAnswer(); await peer.pc.setLocalDescription(ans);
      this.send({ type: "signal", toUserId: fromUserId, kind: "answer", sdp: peer.pc.localDescription });
    } else if (msg.kind === "answer") {
      if (peer.pc.signalingState === "have-local-offer") await peer.pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
    } else if (msg.kind === "ice" && msg.candidate) {
      try { await peer.pc.addIceCandidate(new RTCIceCandidate(msg.candidate)); } catch {}
    }
  }

  private watch(userId: string, stream: MediaStream) {
    if (!stream?.getAudioTracks().length || this.watches.has(userId)) return;
    try {
      if (!this.ctx) this.ctx = new AudioContext();
      if (this.ctx.state === "suspended") void this.ctx.resume().catch(() => {});
      const source = this.ctx.createMediaStreamSource(stream);
      const analyser = this.ctx.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);
      this.watches.set(userId, { analyser, source, lastLoud: 0, speaking: false });
      this.startLevelLoop();
    } catch { }
  }

  private unwatch(userId: string) {
    const w = this.watches.get(userId);
    if (!w) return;
    this.watches.delete(userId);
    try { w.source.disconnect(); } catch { }
    if (w.speaking) this.onSpeaking?.(userId, false);
  }

  private startLevelLoop() {
    if (this.levelRaf != null) return;
    const buf = new Uint8Array(512);
    const tick = () => {
      this.levelRaf = undefined;
      if (!this.watches.size) return;
      const now = performance.now();
      for (const [userId, w] of this.watches) {
        w.analyser.getByteTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; sum += v * v; }
        if (Math.sqrt(sum / buf.length) > 0.02) w.lastLoud = now;
        const speaking = now - w.lastLoud < 350;
        if (speaking !== w.speaking) { w.speaking = speaking; this.onSpeaking?.(userId, speaking); }
      }
      this.levelRaf = requestAnimationFrame(tick);
    };
    this.levelRaf = requestAnimationFrame(tick);
  }

  dropPeer(userId: string) {
    const p = this.peers.get(userId); if (!p) return;
    this.unwatch(userId);
    if (p.statsTimer) window.clearInterval(p.statsTimer);
    try { p.pc.close(); } catch {}
    p.audio.remove(); this.peers.delete(userId);
  }
  stop() {
    for (const id of [...this.watches.keys()]) this.unwatch(id);
    if (this.levelRaf != null) cancelAnimationFrame(this.levelRaf);
    this.levelRaf = undefined;
    if (this.ctx) { void this.ctx.close().catch(() => {}); this.ctx = null; }
    for (const id of [...this.peers.keys()]) this.dropPeer(id);
    this.localStream?.getTracks().forEach((t) => t.stop());
    this.localStream = null; this.muted = false; this.deafened = false;
    this.send({ type: "voice_leave" });
  }
  level(): number {
    // Cheap input level via AnalyserNode is created by settings tester; here report track state only.
    return this.muted ? 0 : 1;
  }
}

export async function listAudioDevices(): Promise<{ inputs: MediaDeviceInfo[]; outputs: MediaDeviceInfo[]; canSelectOutput: boolean }> {
  try { await navigator.mediaDevices.getUserMedia({ audio: true }).then((s) => s.getTracks().forEach((t) => t.stop())); } catch {}
  const devs = await navigator.mediaDevices.enumerateDevices().catch(() => [] as MediaDeviceInfo[]);
  return { inputs: devs.filter((d) => d.kind === "audioinput"), outputs: devs.filter((d) => d.kind === "audiooutput"), canSelectOutput: "setSinkId" in document.createElement("audio") };
}
