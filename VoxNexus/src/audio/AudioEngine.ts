// Web Audio engine for 16 kHz PCM16 mono capture (AudioWorklet),
// simulated noisy-room background noise mixing, 24 kHz PCM16 playback with instant barge-in stop,
// and subtle step-completion chimes.

const WORKLET_CODE = `
class Pcm16CaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._buffer = new Float32Array(512);
    this._offset = 0;
  }
  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0]) return true;
    const ch = input[0];
    let sumSq = 0;
    for (let i = 0; i < ch.length; i++) {
      const s = ch[i];
      sumSq += s * s;
      this._buffer[this._offset++] = s;
      if (this._offset >= this._buffer.length) {
        const pcm16 = new Int16Array(this._buffer.length);
        for (let j = 0; j < this._buffer.length; j++) {
          const clamped = Math.max(-1, Math.min(1, this._buffer[j]));
          pcm16[j] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
        }
        const rms = Math.sqrt(sumSq / ch.length);
        this.port.postMessage({ pcm16: pcm16.buffer, rms }, [pcm16.buffer]);
        this._offset = 0;
      }
    }
    return true;
  }
}
registerProcessor('pcm16-capture-processor', Pcm16CaptureProcessor);
`;

export function int16ToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function base64ToInt16(base64: string): Int16Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Int16Array(bytes.buffer);
}

export class AudioEngine {
  private captureCtx: AudioContext | null = null;
  private playbackCtx: AudioContext | null = null;
  private micStream: MediaStream | null = null;
  private workletNode: AudioWorkletNode | null = null;

  private noiseStreamGain: GainNode | null = null;
  private noiseMonitorGain: GainNode | null = null;
  private noiseEnabled = false;
  private noiseLevel = 0.45;

  private activeSources = new Set<AudioBufferSourceNode>();
  private nextPlayTime = 0;
  private playbackAnalyser: AnalyserNode | null = null;
  private outputLevelInterval: number | null = null;

  public onPcmChunk?: (base64Pcm16: string, rms: number, snrDb: number) => void;
  public onOutputRms?: (rms: number) => void;

  async initCapture(): Promise<void> {
    if (this.captureCtx && this.captureCtx.state === 'running' && this.workletNode) return;

    this.micStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        sampleRate: 16000,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });

    this.captureCtx = new AudioContext({ sampleRate: 16000 });
    if (this.captureCtx.state === 'suspended') await this.captureCtx.resume();

    const blob = new Blob([WORKLET_CODE], { type: 'application/javascript' });
    const url = URL.createObjectURL(blob);
    await this.captureCtx.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);

    const micSource = this.captureCtx.createMediaStreamSource(this.micStream);
    const mixer = this.captureCtx.createGain();
    micSource.connect(mixer);
    this.setupRoomNoise(this.captureCtx, mixer);

    this.workletNode = new AudioWorkletNode(this.captureCtx, 'pcm16-capture-processor');
    this.workletNode.port.onmessage = (ev) => {
      if (!this.captureCtx || this.captureCtx.state !== 'running') return;
      const { pcm16, rms } = ev.data as { pcm16: ArrayBuffer; rms: number };
      const b64 = int16ToBase64(pcm16);
      const noiseFloor = this.noiseEnabled ? 0.04 + this.noiseLevel * 0.25 : 0.004;
      const snr = Math.max(-4, Math.min(36, Math.round(20 * Math.log10((rms + 0.001) / noiseFloor))));
      this.onPcmChunk?.(b64, rms, snr);
    };

    mixer.connect(this.workletNode);
    const silentSink = this.captureCtx.createGain();
    silentSink.gain.value = 0;
    this.workletNode.connect(silentSink);
    silentSink.connect(this.captureCtx.destination);
  }

  private setupRoomNoise(ctx: AudioContext, mixerTarget: GainNode): void {
    const length = ctx.sampleRate * 4;
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      lastOut = (lastOut + 0.02 * white) / 1.02;
      const hum = 0.12 * Math.sin((2 * Math.PI * 100 * i) / ctx.sampleRate);
      data[i] = Math.max(-1, Math.min(1, lastOut * 2.2 + white * 0.15 + hum));
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 1800;

    this.noiseStreamGain = ctx.createGain();
    this.noiseMonitorGain = ctx.createGain();
    this.updateNoiseGains();

    src.connect(filter);
    filter.connect(this.noiseStreamGain);
    filter.connect(this.noiseMonitorGain);
    this.noiseStreamGain.connect(mixerTarget);
    this.noiseMonitorGain.connect(ctx.destination);
    src.start();
  }

  /** Mute or unmute the microphone without ending the session. */
  setMuted(muted: boolean): void {
    this.micStream?.getAudioTracks().forEach((t) => { t.enabled = !muted; });
  }

  setNoise(enabled: boolean, level = 0.45): void {
    this.noiseEnabled = enabled;
    this.noiseLevel = Math.max(0, Math.min(1, level));
    this.updateNoiseGains();
  }

  private updateNoiseGains(): void {
    const streamVal = this.noiseEnabled ? this.noiseLevel * 0.35 : 0;
    const monitorVal = this.noiseEnabled ? this.noiseLevel * 0.12 : 0;
    if (this.noiseStreamGain && this.captureCtx) {
      this.noiseStreamGain.gain.setTargetAtTime(streamVal, this.captureCtx.currentTime, 0.04);
    }
    if (this.noiseMonitorGain && this.captureCtx) {
      this.noiseMonitorGain.gain.setTargetAtTime(monitorVal, this.captureCtx.currentTime, 0.04);
    }
  }

  async ensurePlayback(): Promise<void> {
    if (!this.playbackCtx) {
      this.playbackCtx = new AudioContext({ sampleRate: 24000 });
      this.playbackAnalyser = this.playbackCtx.createAnalyser();
      this.playbackAnalyser.fftSize = 256;
      this.playbackAnalyser.connect(this.playbackCtx.destination);

      const bins = new Uint8Array(this.playbackAnalyser.frequencyBinCount);
      this.outputLevelInterval = window.setInterval(() => {
        if (!this.playbackAnalyser || this.activeSources.size === 0) {
          this.onOutputRms?.(0);
          return;
        }
        this.playbackAnalyser.getByteTimeDomainData(bins);
        let sum = 0;
        for (let i = 0; i < bins.length; i++) {
          const v = (bins[i] - 128) / 128;
          sum += v * v;
        }
        this.onOutputRms?.(Math.sqrt(sum / bins.length));
      }, 60);
    }
    if (this.playbackCtx.state === 'suspended') await this.playbackCtx.resume();
  }

  async enqueuePcm24k(base64Pcm: string): Promise<void> {
    await this.ensurePlayback();
    if (!this.playbackCtx || !this.playbackAnalyser) return;

    const int16 = base64ToInt16(base64Pcm);
    if (int16.length === 0) return;

    const float32 = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i++) float32[i] = int16[i] / 32768;

    const audioBuffer = this.playbackCtx.createBuffer(1, float32.length, 24000);
    audioBuffer.copyToChannel(float32, 0);

    const src = this.playbackCtx.createBufferSource();
    src.buffer = audioBuffer;
    src.connect(this.playbackAnalyser);

    const now = this.playbackCtx.currentTime;
    if (this.nextPlayTime < now + 0.02) this.nextPlayTime = now + 0.05;

    this.activeSources.add(src);
    src.onended = () => this.activeSources.delete(src);
    src.start(this.nextPlayTime);
    this.nextPlayTime += audioBuffer.duration;
  }

  playCue(freq = 660): void {
    try {
      const ctx = this.playbackCtx || new AudioContext();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(freq * 1.25, ctx.currentTime + 0.11);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.14);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.15);
    } catch {
      // ignore audio context restriction
    }
  }

  stopPlaybackImmediately(): void {
    for (const src of this.activeSources) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // ignore
      }
    }
    this.activeSources.clear();
    this.nextPlayTime = 0;
    this.onOutputRms?.(0);
  }

  isPlaying(): boolean {
    return this.activeSources.size > 0;
  }

  async shutdown(): Promise<void> {
    this.stopPlaybackImmediately();
    if (this.outputLevelInterval !== null) {
      clearInterval(this.outputLevelInterval);
      this.outputLevelInterval = null;
    }
    if (this.workletNode) {
      this.workletNode.disconnect();
      this.workletNode = null;
    }
    if (this.micStream) {
      for (const t of this.micStream.getTracks()) t.stop();
      this.micStream = null;
    }
    if (this.captureCtx) {
      await this.captureCtx.close();
      this.captureCtx = null;
    }
    if (this.playbackCtx) {
      await this.playbackCtx.close();
      this.playbackCtx = null;
    }
  }
}
