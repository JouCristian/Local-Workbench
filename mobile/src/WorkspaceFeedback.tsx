import { useEffect, useRef, useState } from 'react';
import { Check, X, Undo2, RotateCw } from 'lucide-react';
import type { WorkspaceView } from './cloud-workspace';
import './feedback.css';
export function WorkspaceFeedback({ view }: { view: WorkspaceView }) {
  const { undo, phase, refreshing, syncNotice } = view;
  const [modal, setModal] = useState(false);
  const [message, show] = useState('');
  const [busy, lock] = useState(false);
  const start = useRef(0);
  const toast = useRef<HTMLDivElement>(null);
  const exit = useRef<Animation | null>(null);
  const lastSyncNotice = useRef('');

  useEffect(() => {
    if (syncNotice && syncNotice !== lastSyncNotice.current) {
      lastSyncNotice.current = syncNotice;
      show(syncNotice);
    } else if (!syncNotice) {
      lastSyncNotice.current = '';
    }
  }, [syncNotice]);
  function retire(done: () => void) {
    const el = toast.current;
    if (!el || matchMedia('(prefers-reduced-motion:reduce)').matches) {
      done();
      return;
    }
    const a = el.animate(
      [
        { opacity: 1, filter: 'blur(0)', transform: 'none' },
        { opacity: 0, filter: 'blur(6px)', transform: 'translateY(12px) scale(.94)' },
      ],
      {
        duration: 340,
        easing: getComputedStyle(el).getPropertyValue('--ease-ios-standard').trim() || 'ease',
        fill: 'forwards',
      },
    );
    exit.current = a;
    a.onfinish = done;
  }
  useEffect(() => {
    if (!undo && !message && phase !== 'error' && !refreshing && phase !== 'loading') return;
    const check = () => setModal(!!document.querySelector('dialog[open],[aria-modal=true]'));
    check();
    const observer = new MutationObserver(check);
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['open', 'aria-modal'],
    });
    return () => observer.disconnect();
  }, [undo?.revision, message, phase, refreshing]);
  useEffect(() => {
    if (!undo || modal || busy) return;
    const timer = setTimeout(() => retire(undo.dismiss), 7160);
    return () => {
      clearTimeout(timer);
      exit.current?.cancel();
    };
  }, [undo?.revision, modal, busy]);
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => retire(() => show('')), 2660);
    return () => {
      clearTimeout(timer);
      exit.current?.cancel();
    };
  }, [message]);
  if (modal) return null;
  if (phase === 'loading' && !view.data)
    return (
      <div className="wb-skeleton" aria-label="加载工作台">
        <i />
        <i />
        <i />
      </div>
    );
  const error = phase === 'error';
  if (!undo && !error && !message && !busy) return null;
  async function act() {
    if (busy) return;
    if (error) {
      view.retry?.();
      return;
    }
    if (!undo) return;
    lock(true);
    try {
      await undo.run();
      show('已撤销');
    } catch {
      show('撤销未完成，请刷新后核对');
      view.retry?.();
    } finally {
      lock(false);
    }
  }
  return (
    <div
      ref={toast}
      key={undo?.revision ?? message}
      className="wb-toast"
      role="status"
      onPointerDown={(e) => {
        start.current = e.clientX;
        if (e.target === e.currentTarget) e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId) || error || busy) return;
        e.currentTarget.style.translate = e.clientX - start.current + 'px 0';
      }}
      onLostPointerCapture={(e) => {
        const el = e.currentTarget;
        const dx = parseFloat(el.style.translate) || 0;
        el.style.translate = '';
        const exit = Math.abs(dx) > 70;
        const a = el.animate(
          [
            { translate: dx + 'px', opacity: 1 },
            { translate: exit ? Math.sign(dx) * 400 + 'px' : '0px', opacity: exit ? 0 : 1 },
          ],
          {
            fill: exit ? 'forwards' : 'none',
            duration: matchMedia('(prefers-reduced-motion:reduce)').matches ? 0 : 340,
            easing: 'cubic-bezier(.22,1,.36,1)',
          },
        );
        if (exit)
          a.onfinish = () => {
            undo?.dismiss();
            show('');
          };
      }}
    >
      {error ? (
        <RotateCw />
      ) : undo ? (
        <button
          type="button"
          className="wb-toast-close"
          aria-label="关闭撤销提示"
          disabled={busy}
          onClick={() =>
            retire(() => {
              undo.dismiss();
              show('');
            })
          }
        >
          <X />
        </button>
      ) : (
        <Check />
      )}
      {error ? '刷新失败' : busy ? '正在撤销…' : message || '工作台已更新'}
      {(undo || error) && (
        <button disabled={busy || (error && !!refreshing)} onClick={act}>
          {error ? (
            '重试'
          ) : (
            <>
              <Undo2 />
              撤销
            </>
          )}
        </button>
      )}
    </div>
  );
}
