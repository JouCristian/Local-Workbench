import { useEffect, useRef, useState } from 'react';
import { Check, Undo2, RotateCw } from 'lucide-react';
import type { WorkspaceView } from './cloud-workspace';
import './feedback.css';
export function WorkspaceFeedback({ view }: { view: WorkspaceView }) {
  const { undo, phase, refreshing } = view;
  const [modal, setModal] = useState(false);
  const [message, show] = useState('');
  const [busy, lock] = useState(false);
  const start = useRef(0);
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
    const timer = setTimeout(undo.dismiss, 7500);
    return () => clearTimeout(timer);
  }, [undo?.revision, modal, busy]);
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => show(''), 3000);
    return () => clearTimeout(timer);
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
  if (!undo && !error && !message && !busy)
    return refreshing ? <div role="status" aria-label="正在刷新" className="wb-refresh" /> : null;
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
      {error ? <RotateCw /> : <Check />}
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
