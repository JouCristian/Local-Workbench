import type { VoiceTransport } from '../../src/domain/voice';

const rate = 16_000;
const limitMs = 120_000;
const asr = 'https://api.deepseek.com/v1/tools/asr';

function wav(audio: AudioBuffer) {
  const length = Math.min(rate * 120, Math.floor((audio.length * rate) / audio.sampleRate));
  if (length < rate / 5) throw new Error('录音太短，请重新录音。');
  const bytes = new ArrayBuffer(44 + length * 2);
  const view = new DataView(bytes);
  const tag = (offset: number, value: string) =>
    [...value].forEach((letter, index) => view.setUint8(offset + index, letter.charCodeAt(0)));
  tag(0, 'RIFF');
  view.setUint32(4, bytes.byteLength - 8, true);
  tag(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, 'data');
  view.setUint32(40, length * 2, true);
  const channels = Array.from({ length: audio.numberOfChannels }, (_, index) =>
    audio.getChannelData(index),
  );
  const ratio = audio.sampleRate / rate;
  for (let i = 0; i < length; i++) {
    const start = i * ratio;
    const end = (i + 1) * ratio;
    let sample = 0;
    for (let j = Math.floor(start); j < end && j < audio.length; j++) {
      const weight = Math.min(end, j + 1) - Math.max(start, j);
      for (const channel of channels) sample += channel[j] * weight;
    }
    sample = Math.min(1, Math.max(-1, sample / (channels.length * ratio)));
    view.setInt16(44 + i * 2, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
  }
  return new Blob([bytes], { type: 'audio/wav' });
}

type Recording = {
  id: string;
  audio: AudioContext;
  controller: AbortController;
  stream?: MediaStream;
  recorder?: MediaRecorder;
  result?: Promise<Blob>;
  meter?: number;
};

export const mobileVoiceAvailable = () =>
  typeof navigator.mediaDevices?.getUserMedia === 'function' &&
  typeof MediaRecorder === 'function' &&
  typeof AudioContext === 'function';

export function createMobileVoice(key: string | undefined): VoiceTransport {
  let recording: Recording | null = null;
  function release(entry: Recording) {
    window.clearInterval(entry.meter);
    entry.stream?.getTracks().forEach((track) => track.stop());
    if (entry.audio.state !== 'closed') void entry.audio.close().catch(() => {});
  }
  return {
    async start(id, onEvent) {
      if (!key || !mobileVoiceAvailable()) throw new Error('当前设备或会话无法录音。');
      if (recording) throw new Error('已有录音正在进行。');
      const audio = new AudioContext();
      const controller = new AbortController();
      const entry: Recording = { id, audio, controller };
      recording = entry;
      void audio.resume().catch(() => {});
      try {
        entry.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } });
        controller.signal.throwIfAborted();
        const input = audio.createMediaStreamSource(entry.stream);
        const analyser = audio.createAnalyser();
        analyser.fftSize = 512;
        input.connect(analyser);
        const mimeType = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find((type) =>
          MediaRecorder.isTypeSupported(type),
        );
        const recorder = new MediaRecorder(entry.stream, mimeType ? { mimeType } : undefined);
        entry.recorder = recorder;
        const chunks: Blob[] = [];
        let size = 0;
        entry.result = new Promise<Blob>((resolve, reject) => {
          recorder.ondataavailable = ({ data }) => {
            if (!data.size || controller.signal.aborted) return;
            size += data.size;
            if (size <= 12_000_000) chunks.push(data);
            else onEvent({ type: 'error', message: '录音超过大小限制，请分段录制。' });
          };
          recorder.onstop = () => resolve(new Blob(chunks, { type: recorder.mimeType }));
          recorder.onerror = () => {
            reject(new Error('录音中断，请重试。'));
            onEvent({ type: 'error', message: '录音中断，请重试。' });
          };
        });
        void entry.result.catch(() => {});
        recorder.start(500);
        const samples = new Float32Array(analyser.fftSize);
        const started = performance.now();
        entry.meter = window.setInterval(() => {
          analyser.getFloatTimeDomainData(samples);
          const rms = Math.sqrt(
            samples.reduce((sum, value) => sum + value * value, 0) / samples.length,
          );
          const elapsed = Math.min(limitMs, performance.now() - started);
          onEvent({ type: 'level', level: Math.min(1, rms * 7), elapsed_ms: elapsed });
          if (elapsed >= limitMs) onEvent({ type: 'limit' });
        }, 55);
      } catch (error) {
        if (recording === entry) recording = null;
        release(entry);
        if (
          error instanceof DOMException &&
          (error.name === 'NotAllowedError' || error.name === 'SecurityError')
        )
          throw new Error('请在系统设置中允许使用麦克风。');
        throw error;
      }
    },
    async finish(id) {
      const entry = recording;
      if (
        !entry ||
        entry.id !== id ||
        !entry.recorder ||
        !entry.result ||
        entry.recorder.state === 'inactive'
      )
        throw new Error('录音已结束，请重新录制。');
      const signal = entry.controller.signal;
      window.clearInterval(entry.meter);
      entry.recorder.stop();
      try {
        const blob = await entry.result;
        entry.stream?.getTracks().forEach((track) => track.stop());
        signal.throwIfAborted();
        if (!blob.size) throw new Error('没有收到录音，请重新录制。');
        const audio = await entry.audio.decodeAudioData(await blob.arrayBuffer());
        signal.throwIfAborted();
        const form = new FormData();
        form.append('file', wav(audio), 'voice.wav');
        const timer = window.setTimeout(() => entry.controller.abort(), 90_000);
        try {
          const response = await fetch(asr, {
            method: 'POST',
            headers: { Authorization: `Bearer ${key}` },
            body: form,
            signal,
            credentials: 'omit',
            cache: 'no-store',
            redirect: 'error',
            referrerPolicy: 'no-referrer',
          }).catch(() => {
            throw new Error('语音识别连接失败或超时，请重新录音。');
          });
          if (!response.ok)
            throw new Error(
              (
                {
                  401: '语音识别无访问权限，请检查 API Key。',
                  403: '语音识别无访问权限，请检查 API Key。',
                  402: 'DeepSeek 余额不足。',
                  429: '语音识别请求过多，请稍后重试。',
                } as Record<number, string>
              )[response.status] ?? 'DeepSeek 暂时无法识别这段录音。',
            );
          const result = await response.json();
          const text = typeof result.text === 'string' ? result.text.trim() : '';
          if (!text || text.length > 12_000) throw new Error('未识别到有效文字，请分段重新录音。');
          return { text, duration_ms: Math.min(limitMs, audio.duration * 1000) };
        } finally {
          window.clearTimeout(timer);
        }
      } finally {
        if (recording === entry) recording = null;
        release(entry);
      }
    },
    async cancel(id) {
      const entry = recording;
      if (!entry || entry.id !== id) return;
      recording = null;
      entry.controller.abort();
      if (entry.recorder && entry.recorder.state !== 'inactive') entry.recorder.stop();
      release(entry);
    },
  };
}
