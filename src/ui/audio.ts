import type { SoundSample, Voice } from '../sim/sound.ts';

const WAVES = ['square', 'triangle', 'sawtooth'] as const;
const VOL = [0, 0.15, 0.4, 1];

interface VoiceNode {
  gain: GainNode;
  osc: OscillatorNode | null;
  noise: AudioBufferSourceNode | null;
  hz: number;
  kind: number;
  loud: number;
}

/**
 * Speaker for Sound chips. The audio context is created on the first click or tap.
 * Volume and mute stay here. They are not written into the workspace save.
 */
export interface Speaker {
  unlock: () => void;
  setMaster: (volume: number, muted: boolean) => void;
  play: (voices: readonly Voice[], samples: readonly SoundSample[]) => void;
  close: () => void;
}

export function createSpeaker(): Speaker {
  let ctx: AudioContext | null = null;
  let master: GainNode | null = null;
  let volume = 0.4;
  let muted = false;
  let hold = 0;
  let processor: ScriptProcessorNode | null = null;
  let noiseBuffer: AudioBuffer | null = null;
  const nodes = new Map<string, VoiceNode>();

  const applyMaster = () => {
    if (!ctx || !master) return;
    master.gain.setTargetAtTime(muted ? 0 : volume, ctx.currentTime, 0.02);
  };

  const ensure = (): AudioContext | null => {
    if (ctx && master) return ctx;
    const AudioCtx = window.AudioContext;
    if (!AudioCtx) return null;
    ctx = new AudioCtx();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : volume;
    master.connect(ctx.destination);
    return ctx;
  };

  const noise = (): AudioBuffer | null => {
    if (!ctx) return null;
    if (noiseBuffer) return noiseBuffer;
    const length = Math.max(1, Math.floor(ctx.sampleRate));
    noiseBuffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
    return noiseBuffer;
  };

  const stopOsc = (node: VoiceNode) => {
    if (!node.osc) return;
    node.osc.disconnect();
    node.osc.stop();
    node.osc = null;
  };

  const stopNoise = (node: VoiceNode) => {
    if (!node.noise) return;
    node.noise.disconnect();
    node.noise.stop();
    node.noise = null;
  };

  const ensureNode = (key: string): VoiceNode | null => {
    const audio = ctx;
    const bus = master;
    if (!audio || !bus) return null;
    const existing = nodes.get(key);
    if (existing) return existing;
    const gain = audio.createGain();
    gain.gain.value = 0;
    gain.connect(bus);
    const created: VoiceNode = { gain, osc: null, noise: null, hz: -1, kind: -1, loud: -1 };
    nodes.set(key, created);
    return created;
  };

  const setLoud = (node: VoiceNode, loud: number) => {
    if (!ctx || node.loud === loud) return;
    node.loud = loud;
    node.gain.gain.setTargetAtTime(loud, ctx.currentTime, 0.02);
  };

  const playTone = (node: VoiceNode, wave: (typeof WAVES)[number], hz: number, kind: number) => {
    const audio = ctx;
    if (!audio) return;
    stopNoise(node);
    node.kind = kind;
    if (!node.osc) {
      const osc = audio.createOscillator();
      osc.type = wave;
      osc.frequency.value = hz;
      osc.connect(node.gain);
      osc.start();
      node.osc = osc;
      node.hz = hz;
      return;
    }
    if (node.osc.type !== wave) node.osc.type = wave;
    if (node.hz !== hz) {
      node.osc.frequency.setTargetAtTime(hz, audio.currentTime, 0.015);
      node.hz = hz;
    }
  };

  const playNoise = (node: VoiceNode) => {
    const audio = ctx;
    const buffer = noise();
    if (!audio || !buffer) return;
    stopOsc(node);
    node.kind = 3;
    if (node.noise) return;
    const source = audio.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.connect(node.gain);
    source.start();
    node.noise = source;
  };

  const ensureDac = () => {
    if (processor || !ctx || !master) return;
    if (typeof ctx.createScriptProcessor !== 'function') return;
    try {
      processor = ctx.createScriptProcessor(2048, 0, 1);
    } catch {
      processor = null;
      return;
    }
    processor.onaudioprocess = (event) => {
      event.outputBuffer.getChannelData(0).fill(hold);
    };
    processor.connect(master);
  };

  return {
    unlock() {
      const audio = ensure();
      if (audio && audio.state === 'suspended') void audio.resume();
      applyMaster();
    },
    setMaster(next, nextMuted) {
      volume = Math.min(1, Math.max(0, next));
      muted = nextMuted;
      applyMaster();
    },
    play(voices, samples) {
      if (!ctx || !master) return;
      const active = new Set<string>();
      for (const voice of voices) {
        const key = `${voice.path}:${voice.channel}`;
        active.add(key);
        const node = ensureNode(key);
        if (!node) continue;
        const loud = (VOL[voice.volume] ?? 0) * 0.25;
        setLoud(node, loud);
        if (voice.wave === 3) playNoise(node);
        else playTone(node, WAVES[voice.wave] ?? 'square', voice.hz, voice.wave);
      }
      for (const [key, node] of nodes) {
        if (!active.has(key)) setLoud(node, 0);
      }
      if (samples.length > 0) {
        const latest = new Map<string, number>();
        for (const sample of samples) latest.set(sample.path, sample.value);
        let sum = 0;
        for (const value of latest.values()) sum += value / 127.5 - 1;
        hold = Math.max(-1, Math.min(1, sum));
        ensureDac();
      }
    },
    close() {
      for (const node of nodes.values()) {
        try {
          node.osc?.stop();
          node.noise?.stop();
        } catch {
          // The source was already stopped.
        }
      }
      nodes.clear();
      processor?.disconnect();
      processor = null;
      void ctx?.close();
      ctx = null;
      master = null;
    },
  };
}
