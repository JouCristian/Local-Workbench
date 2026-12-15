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
  const chip = useRef<HTMLButtonElement>(null),
    dialog = useRef<HTMLDialogElement>(null);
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
  function move(out = false) {
    const node = dialog.current!,
      box = chip.current!.getBoundingClientRect();
    const dx = box.x + box.width / 2 - innerWidth / 2,
      dy = box.y + box.height / 2 - innerHeight / 2;
    const a = node.animate(
      [
        {
          transform: 'translate(' + dx + 'px,' + dy + 'px) scale(.14)',
          opacity: 0,
          borderRadius: '56px',
        },
        { transform: 'none', opacity: 1, borderRadius: '20px' },
      ],
      {
        duration: calendarMotionReduced() ? 0 : out ? 310 : 490,
        direction: out ? 'reverse' : 'normal',
        easing: out ? 'ease-in' : 'cubic-bezier(.22,1,.36,1)',
      },
    );
    if (out)
      a.onfinish = () => {
        node.close();
        toggle(false);
      };
  }
  return (
    <>
      <button
        ref={chip}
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
          move();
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
          move(true);
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) move(true);
        }}
      >
        {open && (
          <>
            <header>
              <strong>{file.name}</strong>
              <button type="button" aria-label="关闭预览" onClick={() => move(true)}>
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
