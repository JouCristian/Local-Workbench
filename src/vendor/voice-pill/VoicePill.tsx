// Adapted from React Bits Voice Pill, David Haz, MIT + Commons Clause.
// Preserve the capsule, scrolling waveform and timer; native capture owns audio.
import { useEffect, useRef } from 'react';
import { LoaderCircle, Mic, Square, X } from 'lucide-react';
import type { VoicePhase } from '../../components/assistant/useVoiceInput';
import './VoicePill.css';

export default function VoicePill({
  phase,
  level,
  elapsed,
  disabled,
  onStart,
  onStop,
  onCancel,
  reduced,
  mobile = false,
}: {
  phase: VoicePhase;
  level: number;
  elapsed: number;
  disabled: boolean;
  onStart: () => void;
  onStop: () => void;
  onCancel: () => void;
  reduced: boolean;
  mobile?: boolean;
}) {
  const wave = useRef<HTMLCanvasElement>(null);
  const sample = useRef(level);
  sample.current = level;
  const recording = phase === 'recording';
  const active = phase !== 'idle';
  const expanded = active && (!mobile || phase !== 'starting');
  useEffect(() => {
    if (!recording) return;
    const canvas = wave.current!;
    const history: number[] = [];
    let width = 0, height = 0, dpr = 1;
    const ink = getComputedStyle(canvas).color;
    const ctx = canvas.getContext('2d');
    const resize = () => {
      dpr = Math.min(2, devicePixelRatio || 1);
      width = Math.max(1, Math.round(canvas.clientWidth * dpr));
      height = Math.max(1, Math.round(canvas.clientHeight * dpr));
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
    };
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();
    let raf = 0,
      last = 0,
      env = 0;
    const frame = (now: number) => {
      if (now - last > 32) {
        last = now;
        env += (Math.max(0, Math.min(1, sample.current)) - env) * 0.35;
        history.push(env);
        if (history.length > 80) history.shift();
        const w = width, h = height;
        if (ctx) {
          ctx.clearRect(0, 0, w, h);
          ctx.fillStyle = ink;
          const bw = 2 * dpr,
            step = 3 * dpr;
          for (let i = 0; i < history.length; i++) {
            const value = reduced ? 0.25 : history[history.length - 1 - i];
            const x = w - (i + 1) * step;
            if (x + bw < 0) break;
            const bar = Math.max(bw, (0.1 + 0.9 * value) * h);
            const t = Math.min(1, Math.max(0, (x + bw / 2) / (w * 0.55)));
            ctx.globalAlpha = (0.35 + 0.65 * value) * t * t * (3 - 2 * t);
            ctx.beginPath();
            ctx.roundRect(x, (h - bar) / 2, bw, bar, bw / 2);
            ctx.fill();
          }
          ctx.globalAlpha = 1;
        }
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => { observer.disconnect(); cancelAnimationFrame(raf); };
  }, [recording, reduced]);
  const seconds = Math.floor(elapsed / 1000);
  const label = recording
    ? '停止录音并识别'
    : phase === 'recognizing'
      ? '正在识别语音'
      : phase === 'starting'
        ? '正在打开麦克风'
        : '开始语音输入';
  return (
    <div className="voice-pill-slot" data-expanded={expanded} data-voice-phase={phase} data-mobile={mobile || undefined}>
      <button
        type="button"
        className="voice-pill"
        data-state={phase}
        aria-label={label}
        aria-keyshortcuts={active ? 'Enter Escape' : 'Control+Shift+Space'}
        aria-pressed={recording}
        aria-busy={phase === 'starting' || phase === 'recognizing'}
        disabled={disabled || phase === 'starting' || phase === 'recognizing'}
        title={
          disabled
            ? '配置 API 后可使用语音输入'
            : mobile ? '音频发送至 DeepSeek，最多两分钟。识别后插入输入框。'
            : expanded
              ? 'Enter 停止并识别 · Esc 取消；识别后核对文字，再手动发送'
              : 'Ctrl+Shift+Space 开始录音；音频发送至 DeepSeek，最多两分钟'
        }
        onPointerDown={(e) => e.preventDefault()}
        onClick={recording ? onStop : onStart}
      >
        <span className="voice-pill__capsule" aria-hidden="true" />
        <canvas ref={wave} className="voice-pill__wave" aria-hidden="true" />
        <span className="voice-pill__time" aria-hidden="true">
          {phase === 'recognizing'
            ? '识别中'
            : phase === 'starting'
              ? (mobile ? '' : '准备中')
              : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`}
        </span>
        <span className="voice-pill__glyph" aria-hidden="true">
          <Mic className="voice-pill__mic" size={19} />
          <Square className="voice-pill__stop" size={12} fill="currentColor" />
          <LoaderCircle className="voice-pill__loader" size={18} />
        </span>
      </button>
      <button
        type="button"
        className="voice-pill__cancel"
        aria-label="取消语音输入"
        tabIndex={expanded ? 0 : -1}
        inert={!expanded}
        onPointerDown={(e) => e.preventDefault()}
        onClick={onCancel}
        title="取消语音输入（Esc）"
      >
        <X size={13} />
      </button>
      <span className="voice-pill__status" role="status" aria-live="polite">
        {active ? label : ''}
      </span>
    </div>
  );
}
