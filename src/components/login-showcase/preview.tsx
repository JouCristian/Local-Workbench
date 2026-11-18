import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Pause, Play, RotateCcw } from 'lucide-react';
import mark from '../../../src-tauri/icons/source.svg';
import { useMotionPreference } from '../motion';
import { LoginShowcase } from './LoginShowcase';
import './preview.css';

const query = new URLSearchParams(location.search);
const requestedTime = Number(query.get('t'));
const time = query.has('t') && Number.isFinite(requestedTime) ? requestedTime : undefined;
if (query.has('stage')) document.documentElement.dataset.stageOnly = '';

function Preview() {
  const [playing, setPlaying] = useState(true);
  const [restart, setRestart] = useState(0);
  const reduced = useMotionPreference();
  return (
    <main className="preview">
      <div className="preview-film">
        <LoginShowcase playing={playing} time={time} restart={restart} />
      </div>
      <aside className="preview-side">
        <div className="preview-content">
          <img src={mark} alt="" width="52" height="52" />
          <p className="preview-label">登录页动效预览</p>
          <h1>Local Workbench</h1>
          <p className="preview-description">
            任务、时间，与工作台助手。
            <br />
            在自己的节奏里，把事情安排好。
          </p>
          {reduced ? (
            <p className="preview-description">已按系统的减少动态效果设置显示静态画面。</p>
          ) : (
            <div className="preview-controls">
              <button type="button" onClick={() => setPlaying(!playing)}>
                {playing ? <Pause size={15} /> : <Play size={15} />}
                {playing ? '暂停' : '播放'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setRestart((value) => value + 1);
                  setPlaying(true);
                }}
              >
                <RotateCcw size={15} /> 重播
              </button>
            </div>
          )}
        </div>
        <small>Windows 桌面应用 · 演示数据</small>
      </aside>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<Preview />);
