import type { VoiceEvent } from '../../../src/data/voice';

type Results = { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }>> };
type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: Results) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};
type Run = {
  owner: string;
  speech: Recognition;
  start: number;
  text: string;
  ended?: boolean;
  timer: number;
  resolve?: (result: { text: string; duration_ms: number }) => void;
  reject?: (error: Error) => void;
  send: (event: VoiceEvent) => void;
};
const sessions = new Map<string, Run>();

function release(id: string) {
  const active = sessions.get(id);
  if (active) window.clearInterval(active.timer);
  sessions.delete(id);
  return active;
}

export function startSpeech(owner: string, id: string, send: (event: VoiceEvent) => void) {
  const host = window as Window & {
    SpeechRecognition?: new () => Recognition;
    webkitSpeechRecognition?: new () => Recognition;
  };
  const Speech = host.SpeechRecognition ?? host.webkitSpeechRecognition;
  if (!Speech) throw new Error('当前浏览器不支持语音识别，可使用输入法麦克风');
  if (sessions.size) throw new Error('已有录音正在进行');
  const speech = new Speech();
  speech.lang = navigator.language || 'zh-CN';
  speech.continuous = true;
  speech.interimResults = true;
  const run: Run = { owner, speech, start: Date.now(), text: '', send, timer: 0 };
  speech.onresult = (event) => {
    run.text = Array.from(event.results, (result) => result[0]?.transcript ?? '').join('');
  };
  speech.onerror = ({ error }) => {
    const current = release(id);
    if (!current) return;
    const message =
      error === 'not-allowed' ? '请允许浏览器使用麦克风' : '语音识别失败，请重试或使用输入法麦克风';
    if (run.reject) run.reject(new Error(message));
    else send({ type: 'error', message });
  };
  speech.onend = () => {
    if (!sessions.has(id)) return;
    run.ended = true;
    if (!run.resolve && run.text.trim()) {
      send({ type: 'limit' });
      return;
    }
    release(id);
    if (!run.text.trim()) {
      if (run.reject) run.reject(new Error('没有识别到语音'));
      else send({ type: 'error', message: '没有识别到语音' });
    } else run.resolve?.({ text: run.text.trim(), duration_ms: Date.now() - run.start });
  };
  sessions.set(id, run);
  try {
    speech.start();
  } catch (error) {
    release(id);
    throw error;
  }
  run.timer = window.setInterval(() => {
    const elapsed = Date.now() - run.start;
    if (elapsed > 120_000) {
      window.clearInterval(run.timer);
      send({ type: 'limit' });
    } else send({ type: 'level', elapsed_ms: elapsed, level: 0 });
  }, 100);
}

export function stopSpeech(owner: string, id: string) {
  const run = sessions.get(id);
  if (!run || run.owner !== owner) throw new Error('录音已结束');
  if (run.ended) {
    release(id);
    return Promise.resolve({ text: run.text.trim(), duration_ms: Date.now() - run.start });
  }
  return new Promise<{ text: string; duration_ms: number }>((resolve, reject) => {
    run.resolve = resolve;
    run.reject = reject;
    window.setTimeout(() => {
      if (sessions.get(id) !== run) return;
      release(id);
      if (run.text.trim()) resolve({ text: run.text.trim(), duration_ms: Date.now() - run.start });
      else reject(new Error('没有识别到语音'));
    }, 2500);
    try {
      run.speech.stop();
    } catch {
      run.speech.onend?.();
    }
  });
}

export function cancelSpeech(owner: string, id?: string) {
  for (const [key, run] of sessions) {
    if (run.owner !== owner || (id && key !== id)) continue;
    release(key);
    run.speech.abort();
    run.reject?.(new Error('已取消录音'));
  }
}
