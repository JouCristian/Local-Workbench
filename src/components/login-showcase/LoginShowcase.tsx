import { useEffect, useRef } from 'react';
import mark from '../../../src-tauri/icons/source.svg';
import { useMotionPreference } from '../motion';
import overview from './textures/overview.png';
import horizon from './textures/horizon.png';
import projects from './textures/projects.png';
import taskDetail from './textures/task-detail.png';
import schedule from './textures/schedule.png';
import scheduleDetail from './textures/schedule-detail.png';
import assistant from './textures/assistant.png';
import assistantDetail from './textures/assistant-detail.png';
import {
  between,
  brandReturn,
  chapters,
  dissolve,
  showcaseLength,
  showcasePoster,
  slidePose,
  typeReveal,
} from './choreography';
import './login-showcase.css';

const textures = [
  [overview, horizon],
  [projects, taskDetail],
  [schedule, scheduleDetail],
  [assistant, assistantDetail],
];

export function LoginShowcase({
  playing = true,
  time,
  restart = 0,
}: {
  playing?: boolean;
  time?: number;
  restart?: number;
}) {
  const screen = useRef<HTMLDivElement>(null);
  const playhead = useRef(0);
  const reduced = useMotionPreference();
  useEffect(() => {
    const el = screen.current;
    if (!el) return;
    const fit = () => {
      el.style.setProperty(
        '--showcase-scale',
        String(Math.min(el.clientWidth / 840, el.clientHeight / 960)),
      );
    };
    const resize = new ResizeObserver(fit);
    resize.observe(el);
    fit();
    return () => resize.disconnect();
  }, []);
  useEffect(() => {
    playhead.current = 0;
  }, [restart]);
  useEffect(() => {
    const el = screen.current;
    if (!el) return;
    const brand = el.querySelector<HTMLElement>('.showcase-brand')!;
    const scenes = [...el.querySelectorAll<HTMLElement>('.showcase-scene')];
    const marks = [...el.querySelectorAll<HTMLElement>('.showcase-chapter-tick i')];
    const pose = (node: HTMLElement, name: string, value: number, unit = '') => {
      const next = value.toFixed(4) + unit;
      if (node.style.getPropertyValue(name) !== next) node.style.setProperty(name, next);
    };
    const setVisible = (node: HTMLElement, active: boolean) => {
      const next = active ? 'visible' : 'hidden';
      if (node.style.visibility !== next) node.style.visibility = next;
    };
    const draw = (seconds: number) => {
      const at = ((seconds % showcaseLength) + showcaseLength) % showcaseLength;
      const first = chapters[0].start;
      const brandIn = between(at, brandReturn + 0.35, brandReturn + dissolve);
      const brandOut = between(at, first, first + 0.24);
      const brandVisibility = 1 - brandOut + brandIn;
      const arc = between(at, 0.15, first + 0.35);
      const lift = Math.sin(Math.PI * arc) ** 2;
      setVisible(brand, brandVisibility > 0.001);
      pose(brand, '--alpha', brandVisibility);
      pose(brand, '--brand-lift', lift);
      pose(
        brand,
        '--brand-copy',
        1 -
          between(at, first, first + 0.21) +
          between(at, brandReturn + 0.48, brandReturn + dissolve),
      );
      pose(
        brand,
        '--brand-slide',
        brandIn > 0 && brandIn < 1 ? (1 - brandIn) * 22 : -18 * Math.min(brandOut, 1 - brandIn),
        'px',
      );
      for (const [index, scene] of scenes.entries()) {
        const chapter = chapters[index];
        const end = chapters[index + 1]?.start ?? brandReturn;
        const visible = at >= chapter.start && at < end + dissolve;
        setVisible(scene, visible);
        if (visible) {
          const p = slidePose(at, chapter.start, end);
          const text = typeReveal(at - chapter.start);
          pose(scene, '--alpha', p.opacity);
          pose(scene, '--copy-alpha', p.copyOpacity);
          pose(scene, '--slide', p.slide, 'px');
          pose(scene, '--far', p.far, 'px');
          pose(scene, '--mid', p.mid, 'px');
          pose(scene, '--near', p.near, 'px');
          pose(scene, '--lift', p.lift);
          pose(scene, '--headline-y', text.title, 'px');
          pose(scene, '--detail-y', text.detail, 'px');
          pose(scene, '--line', text.line);
        }
        pose(marks[index], '--chapter-fill', between(at, chapter.start, end) * (1 - brandIn));
      }
    };
    if (time !== undefined || reduced || !playing) {
      draw(time ?? (reduced ? showcasePoster : playhead.current));
      return;
    }
    let frame = 0;
    let last: number | null = null;
    let visible = false;
    let disposed = false;
    let ready = false;
    const tick = (now: number) => {
      if (last !== null)
        playhead.current = (playhead.current + (now - last) / 1000) % showcaseLength;
      last = now;
      draw(playhead.current);
      frame = requestAnimationFrame(tick);
    };
    const sync = () => {
      if (disposed) return;
      cancelAnimationFrame(frame);
      last = null;
      if (visible && ready && !document.hidden) frame = requestAnimationFrame(tick);
    };
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      sync();
    });
    observer.observe(el);
    document.addEventListener('visibilitychange', sync);
    draw(playhead.current);
    void Promise.allSettled([...el.querySelectorAll('img')].map((image) => image.decode())).then(
      () => {
        ready = true;
        sync();
      },
    );
    return () => {
      disposed = true;
      observer.disconnect();
      document.removeEventListener('visibilitychange', sync);
      cancelAnimationFrame(frame);
    };
  }, [playing, reduced, time, restart]);
  return (
    <div
      ref={screen}
      className="login-showcase"
      role="img"
      aria-label="Local Workbench 产品展示：总览、任务与项目、日程和工作台助手"
    >
      <div className="showcase-stage" aria-hidden="true">
        <header className="showcase-signature">
          <img src={mark} alt="" width="44" height="44" draggable={false} />
          <span>Local Workbench</span>
          <span className="showcase-signature-line" />
        </header>
        <div className="showcase-brand">
          <div className="showcase-brand-plate">
            <div className="showcase-brand-orbit" />
            <img src={mark} alt="" width="196" height="196" draggable={false} />
          </div>
          <div className="showcase-brand-copy">
            <p>任务、时间，与工作台助手</p>
            <h2>
              把时间留给
              <br />
              重要的事。
            </h2>
          </div>
        </div>
        {chapters.map((chapter, index) => (
          <section key={chapter.id} className={`showcase-scene showcase-${chapter.id}`}>
            <div className="showcase-copy">
              <p className="showcase-kicker">
                <b>{String(index + 1).padStart(2, '0')}</b>
                {chapter.label}
              </p>
              <div className="showcase-title-mask">
                <h2>{chapter.title}</h2>
              </div>
              <div className="showcase-rule" />
              <div className="showcase-detail-mask">
                <p>{chapter.detail}</p>
              </div>
            </div>
            <div className="showcase-visual">
              <div className="showcase-halo" />
              <div className="showcase-window">
                <img src={textures[index][0]} alt="" draggable={false} />
              </div>
              <div className="showcase-inset">
                <img src={textures[index][1]} alt="" draggable={false} />
              </div>
            </div>
          </section>
        ))}
        <footer className="showcase-chapters">
          {chapters.map((chapter) => (
            <span className="showcase-chapter-tick" key={chapter.id}>
              <i />
            </span>
          ))}
        </footer>
      </div>
    </div>
  );
}
