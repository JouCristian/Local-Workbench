import { useEffect, useRef, useState } from 'react';
import { FileText, X, Image as Photo } from 'lucide-react';
import type { MobileAttachment } from './assistant-attachments';
import {
  getCachedAssistantThumb,
  loadAssistantImagePreview,
  loadAssistantImageThumb,
} from './assistant-media';
import { calendarMotionReduced } from './use-calendar-pager';

// Files are scoped by the conversation cache. Keep only a small decoded preview on tab changes.
const thumbs = new WeakMap<File, string>();

function dismissPreviewDialog(node: HTMLDialogElement | null, onClosed: () => void) {
  if (!node || node.hasAttribute('data-closing')) return;
  const finish = () => {
    node.close();
    delete node.dataset.closing;
    onClosed();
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

export function FileChip({
  item,
  hideImageName = false,
}: {
  item: MobileAttachment;
  hideImageName?: boolean;
}) {
  const { kind, file } = item;
  const image = kind === 'image',
    pdf = /\.pdf$/i.test(file.name),
    office = /\.(docx?|pptx?|xlsx?)$/i.test(file.name);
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
      c.width = c.height = 180;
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
        180,
        180,
      );
      const small = c.toDataURL('image/jpeg', 0.84);
      thumbs.set(file, small);
      setThumb(small);
    };
    img.src = src;
    return () => {
      img.onload = null;
      URL.revokeObjectURL(src);
    };
  }, [file, image]);
  const [text, read] = useState('');
  const [state, status] = useState<'loading' | 'ready' | 'failed'>('loading');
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
    let live = true;
    const timer = setTimeout(() => {
      if (live) status((old) => (old === 'loading' ? 'failed' : old));
    }, 15000);
    if (!image && !pdf) {
      const task = office
        ? /x$/i.test(file.name)
          ? import('./office-preview').then((m) => m.officeText(file))
          : Promise.resolve('')
        : file.text();
      void task.then(
        (value) => {
          if (live) {
            read(value);
            status('ready');
            clearTimeout(timer);
          }
        },
        () => {
          if (live) status('failed');
        },
      );
    }
    return () => {
      live = false;
      clearTimeout(timer);
      URL.revokeObjectURL(src);
    };
  }, [file, image, office, open, pdf]);

  const dismiss = () => dismissPreviewDialog(dialog.current, () => toggle(false));
  const imageOnly = image && hideImageName;

  return (
    <>
      <button
        type="button"
        className="ai-file"
        data-image-only={imageOnly || undefined}
        aria-label={imageOnly ? `查看图片 ${file.name}` : undefined}
        onClick={() => {
          set('');
          read('');
          status('loading');
          toggle(true);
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
        {!imageOnly && <span>{file.name}</span>}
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
            <div className="ai-preview-body" aria-busy={state === 'loading'}>
              {state === 'loading' && (
                <span role="status" aria-label="正在加载预览" className="auth-spinner" />
              )}
              {state === 'failed' ? (
                <p>暂时无法预览该附件</p>
              ) : image ? (
                url && (
                  <img
                    src={url}
                    alt={file.name}
                    onLoad={() => status('ready')}
                    onError={() => status('failed')}
                  />
                )
              ) : pdf ? (
                url && (
                  <iframe
                    title={file.name}
                    src={url}
                    onLoad={() => status('ready')}
                    onError={() => status('failed')}
                  />
                )
              ) : (
                state === 'ready' &&
                (office && !text ? (
                  <p>Office 文档 · {Math.ceil(file.size / 1024)} KB</p>
                ) : (
                  <pre>{text}</pre>
                ))
              )}
            </div>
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

export function StoredImageChip({
  mediaKey,
  name,
}: {
  mediaKey: string;
  name: string;
}) {
  const [thumb, setThumb] = useState<string | null>(() => getCachedAssistantThumb(mediaKey) ?? null);
  const [missing, setMissing] = useState(false);
  const [open, toggle] = useState(false);
  const [url, setUrl] = useState('');
  const [state, status] = useState<'loading' | 'ready' | 'failed'>('loading');
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    let live = true;
    const cached = getCachedAssistantThumb(mediaKey);
    if (cached) {
      setThumb(cached);
      setMissing(false);
      return;
    }
    void loadAssistantImageThumb(mediaKey).then((resolved) => {
      if (!live) return;
      if (resolved) {
        setThumb(resolved);
        setMissing(false);
      } else {
        setMissing(true);
      }
    });
    return () => {
      live = false;
    };
  }, [mediaKey]);

  useEffect(() => {
    if (!open) return;
    let live = true;
    let objectUrl = '';
    void loadAssistantImagePreview(mediaKey).then((res) => {
      if (!live) {
        if (res?.url) URL.revokeObjectURL(res.url);
        return;
      }
      if (!res) {
        status('failed');
        return;
      }
      objectUrl = res.url;
      setUrl(res.url);
    });
    return () => {
      live = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [mediaKey, open]);

  const dismiss = () => dismissPreviewDialog(dialog.current, () => toggle(false));

  if (missing && !thumb) {
    return (
      <span className="ai-file-missing" aria-label={name}>
        <Photo width={18} height={18} aria-hidden="true" />
      </span>
    );
  }

  return (
    <>
      <button
        type="button"
        className="ai-file"
        data-image-only="true"
        aria-label={`查看图片 ${name}`}
        onClick={() => {
          setUrl('');
          status('loading');
          toggle(true);
          dialog.current!.showModal();
        }}
      >
        {thumb ? <img src={thumb} decoding="async" alt="" /> : <Photo width={38} height={38} />}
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
              <strong>{name}</strong>
              <button type="button" aria-label="关闭预览" onClick={() => dismiss()}>
                <X />
              </button>
            </header>
            <div className="ai-preview-body" aria-busy={state === 'loading'}>
              {state === 'loading' && (
                <span role="status" aria-label="正在加载预览" className="auth-spinner" />
              )}
              {state === 'failed' ? (
                <p>该图片预览已过期或不可用</p>
              ) : (
                url && (
                  <img
                    src={url}
                    alt={name}
                    onLoad={() => status('ready')}
                    onError={() => status('failed')}
                  />
                )
              )}
            </div>
          </>
        )}
      </dialog>
    </>
  );
}
