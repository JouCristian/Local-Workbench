import type { Attachment } from '../../domain/assistant';
import { Modal } from '../Modal';

export function AttachmentPreview({
  attachment,
  close,
}: {
  attachment: Attachment;
  close: () => void;
}) {
  const safeImage =
    attachment.kind === 'image' &&
    /^data:image\/(png|jpeg|gif|webp);base64,/i.test(attachment.content);
  return (
    <Modal title={attachment.name} close={close}>
      <div className="attachment-preview modal-scroll stable-scroll">
        {safeImage ? (
          <img src={attachment.content} alt={attachment.name} />
        ) : attachment.kind === 'text' ? (
          <pre tabIndex={0}>{attachment.content || '（空文件）'}</pre>
        ) : (
          <p role="alert">这份图片的格式无法安全预览。</p>
        )}
      </div>
      <footer className="modal-footer attachment-preview-footer">
        <span>
          {attachment.kind === 'image' ? '图片' : '文本'} ·{' '}
          {attachment.bytes < 1024
            ? `${attachment.bytes} B`
            : `${(attachment.bytes / 1024).toFixed(1)} KB`}{' '}
          · 仅本地预览
        </span>
        <button type="button" onClick={close}>
          关闭预览
        </button>
      </footer>
    </Modal>
  );
}
