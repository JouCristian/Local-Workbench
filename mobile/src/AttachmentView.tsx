import { useEffect, useRef, useState } from 'react';
import { FileText, X, Image as Photo } from 'lucide-react';
import type { MobileAttachment } from './assistant-attachments';
import { calendarMotionReduced } from './use-calendar-pager';
// Files are scoped by the conversation cache. Keep only a small decoded preview on tab changes.
const thumbs = new WeakMap<File, string>();
export function FileChip({ item }: { item: MobileAttachment }) {
  const { kind, file } = item;
  const [url, set] = useState('');
  const [thumb, setThumb] = useState(() => thumbs.get(file));
  useEffect(() => {
    if (!image || thumbs.has(file)) return;
    const src = URL.createObjectURL(file);
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      const c = document.createElement('canvas');
      const size = Math.min(img.naturalWidth, img.naturalHeight);
      c.width = c.height = 114;
      const ctx = c.getContext('2d');
      if (!ctx || !size) return;
      ctx.drawImage(
        img,
        (img.naturalWidth - size) / 2,
        (img.naturalHeight - size) / 2,
        size,
        size,
        0,
        0,
        114,
        114,
      );
      const small = c.toDataURL('image/png');
      thumbs.set(file, small);
      setThumb(small);
    };
    img.src = src;
    return () => {
      img.onload = null;
      URL.revokeObjectURL(src);
    };
  }, [file, kind]);
  const [text, read] = useState('');
  const image = kind === 'image',
    pdf = /\.pdf$/i.test(file.name),
    office = /\.(docx?|pptx?|xlsx?)$/i.test(file.name);
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, toggle] = useState(false);
  useEffect(() => {
    if (!open) return;
    const src = URL.createObjectURL(
      file.slice(
        0,
        file.size,
        pdf ? 'application/pdf' : image ? file.type : 'application/octet-stream',
      ),
    );
    set(src);
    return () => URL.revokeObjectURL(src);
  }, [file, open]);
  function dismiss() {
    const node = dialog.current!;
    if (node.hasAttribute('data-closing')) return;
    const finish = () => {
      node.close();
      delete node.dataset.closing;
      toggle(false);
    };
    if (calendarMotionReduced()) {
      finish();
      return;
    }
    node.dataset.closing = '';
    const exit = node
      .getAnimations()
      .find((a) => a instanceof CSSAnimation && a.animationName === 'assistant-delete-panel-out');
    if (exit) void exit.finished.then(finish, finish);
    else finish();
  }
  return (
    <>
      <button
        type="button"
        className="ai-file"
        onClick={() => {
          toggle(true);
          if (office && /x$/i.test(file.name))
            void import('./office-preview')
              .then((m) => m.officeText(file))
              .then(read, () => read(''));
          if (!image && !pdf && !office)
            void file.text().then(read, () => read('暂时无法读取文件'));
          dialog.current!.showModal();
        }}
      >
        {image && thumb ? (
          <img src={thumb} decoding="async" alt="" />
        ) : image ? (
          <Photo width={38} height={38} />
        ) : (
          <FileText />
        )}
        <span>{file.name}</span>
      </button>
      <dialog
        ref={dialog}
        className="ai-preview"
        onCancel={(e) => {
          e.preventDefault();
          dismiss();
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) dismiss();
        }}
      >
        {open && (
          <>
            <header>
              <strong>{file.name}</strong>
              <button type="button" aria-label="关闭预览" onClick={() => dismiss()}>
                <X />
              </button>
            </header>
            {image ? (
              <img src={url} alt={file.name} />
            ) : pdf ? (
              <iframe title={file.name} src={url} />
            ) : office && !text ? (
              <p>Office 文档 · {Math.ceil(file.size / 1024)} KB</p>
            ) : (
              <pre>{text}</pre>
            )}
            {!image && (
              <a href={url} download={file.name}>
                下载原文件
              </a>
            )}
          </>
        )}
      </dialog>
    </>
  );
}
