import { useEffect, useRef, useState } from 'react';
import { FileText, X, Image as Photo } from 'lucide-react';
import type { MobileAttachment } from './assistant-attachments';
import { calendarMotionReduced } from './use-calendar-pager';
export function FileChip({ item }: { item: MobileAttachment }) {
  const { kind, file } = item;
  const [url, set] = useState('');
  const [text, read] = useState('');
  const image = kind === 'image',
    pdf = /\.pdf$/i.test(file.name),
    office = /\.(docx?|pptx?|xlsx?)$/i.test(file.name);
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, toggle] = useState(false);
  useEffect(() => {
    const src = URL.createObjectURL(
      file.slice(
        0,
        file.size,
        pdf ? 'application/pdf' : image ? file.type : 'application/octet-stream',
      ),
    );
    set(src);
    return () => URL.revokeObjectURL(src);
  }, [file]);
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
        {image && url ? <img src={url} alt="" /> : image ? <Photo /> : <FileText />}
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
