import {Priority} from './Planning';
import {taskTone} from './task-tone';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { ChevronRight, Folder, SquareCheck } from 'lucide-react';
import type { Project, Task } from '../../src/domain/model';
import { calendarMotionReduced } from './use-calendar-pager';

const labels = ['任务', '项目'];

export function AgendaCollection({ tasks, projects, archived, onTask, onProject }: {
  tasks: Task[];
  projects: Project[];
  archived: boolean;
  onTask: (task: Task) => void;
  onProject: (project: Project) => void;
}) {
  const id = useId();
  const pager = useRef<HTMLDivElement>(null);
  const indicator = useRef<HTMLSpanElement>(null);
  const destination = useRef<number | null>(null);
  const settled = useRef(0);
  const stretch = useRef<Animation | null>(null);
  const [section, setSection] = useState(0);
  useLayoutEffect(() => {
    const shape = indicator.current;
    if (!shape || settled.current === section) return;
    settled.current = section;
    if (calendarMotionReduced()) return;
    const scale = getComputedStyle(shape).scale;
    stretch.current?.cancel();
    stretch.current = shape.animate([
      { scale }, { scale: '1.08 .93', offset: .34 }, { scale: '.99 1.02', offset: .72 }, { scale: '1' },
    ], { duration: 420, easing: 'cubic-bezier(.22,1,.36,1)' });
  }, [section]);
  function go(index: number) {
    const track = pager.current;
    if (!track) return;
    destination.current = index;
    setSection(index);
    track.scrollTo({ left: index * track.clientWidth, behavior: calendarMotionReduced() ? 'instant' : 'smooth' });
  }

  return (
    <div className="agenda-collection">
      <div className="agenda-collection-tabs" role="tablist" aria-label={archived ? '归档分类' : '任务与项目分类'} data-projects={section === 1 || undefined}>
        <span ref={indicator} className="agenda-collection-indicator" aria-hidden="true" />
        {labels.map((label, index) => (
          <button key={label} type="button" role="tab" id={`${id}-tab-${index}`}
            aria-selected={section === index} aria-controls={`${id}-page-${index}`}
            onKeyDown={(event) => {
              if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
              event.preventDefault();
              const next = event.key === 'ArrowLeft' ? 0 : 1;
              go(next);
              document.getElementById(`${id}-tab-${next}`)?.focus();
            }}
            onClick={() => go(index)}>{label}</button>
        ))}
      </div>
      <div className="agenda-collection-pager" ref={pager} onPointerDown={() => { destination.current = null; }} onScroll={(event) => {
        const track = event.currentTarget;
        if (destination.current !== null) {
          if (Math.abs(track.scrollLeft - destination.current * track.clientWidth) < 2) destination.current = null;
          else return;
        }
        setSection(track.scrollLeft >= track.clientWidth / 2 ? 1 : 0);
      }}>
        <div className="agenda-actions agenda-collection-page" role="tabpanel" id={`${id}-page-0`} aria-labelledby={`${id}-tab-0`} inert={section !== 0}>
          {tasks.length ? tasks.map((item) => (
            <button key={item.id} type="button" data-tone={archived?"rest":taskTone(item)} onClick={() => onTask(item)}>
              <SquareCheck aria-hidden="true" /><span>{item.title} <Priority task={item}/></span><ChevronRight aria-hidden="true" />
            </button>
          )) : <p>{archived ? '暂无归档任务' : '暂无任务'}</p>}
        </div>
        <div className="agenda-actions agenda-collection-page" role="tabpanel" id={`${id}-page-1`} aria-labelledby={`${id}-tab-1`} inert={section !== 1}>
          {projects.length ? projects.map((item) => (
            <button key={item.id} type="button" onClick={() => onProject(item)}>
              <Folder aria-hidden="true" /><span>{item.title}</span><ChevronRight aria-hidden="true" />
            </button>
          )) : <p>{archived ? '暂无归档项目' : '暂无项目'}</p>}
        </div>
      </div>
    </div>
  );
}
