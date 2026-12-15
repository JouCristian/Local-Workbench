import {
  DeepSeekFailure,
  type DeepSeekContentPart,
  type DeepSeekSession,
} from './assistant-deepseek';

const textExtensions = [
  'txt',
  'md',
  'csv',
  'tsv',
  'log',
  'json',
  'xml',
  'yaml',
  'yml',
  'js',
  'ts',
  'py',
  'rs',
  'c',
  'cpp',
  'h',
  'v',
  'sv',
];
const documentExtensions = ['pdf', 'doc', 'docx', 'ppt', 'pptx', 'xls', 'xlsx'];
const imageTypes: Record<string, string> = {
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
};

export const attachmentLimit = 4;
export const acceptedFiles = [...textExtensions, ...documentExtensions]
  .map((extension) => `.${extension}`)
  .join(',');
export type AttachmentKind = 'image' | 'file';
export type MobileAttachment = { id: string; file: File; kind: AttachmentKind };

const extensionOf = (file: File) => file.name.split('.').at(-1)?.toLowerCase() ?? '';
export const needsFlash = ({ file, kind }: MobileAttachment) =>
  kind === 'image' || documentExtensions.includes(extensionOf(file));

export function stageAttachment(file: File, kind: AttachmentKind): MobileAttachment {
  const extension = extensionOf(file);
  if (!file.size) throw new Error(`「${file.name}」是空文件。`);
  if (
    kind === 'image' &&
    !(
      file.type.startsWith('image/') ||
      Object.hasOwn(imageTypes, extension) ||
      ['heic', 'heif'].includes(extension)
    )
  )
    throw new Error('请选择照片或图片。');
  if (kind === 'file' && ![...textExtensions, ...documentExtensions].includes(extension))
    throw new Error('文件支持 PDF、Office、文本、表格和常见代码格式。');
  const text = kind === 'file' && textExtensions.includes(extension);
  if (file.size > (text ? 32 * 1024 : 8 * 1024 * 1024))
    throw new Error(text ? '文本文件最大 32 KB。' : '每个附件最大 8 MB。');
  return { id: crypto.randomUUID(), file, kind };
}

function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new DeepSeekFailure('attachment'));
    reader.readAsDataURL(blob);
  });
}

async function imageUrl(file: File): Promise<string> {
  const mime = Object.values(imageTypes).includes(file.type)
    ? file.type
    : imageTypes[extensionOf(file)];
  if (mime && file.size <= 512 * 1024) return dataUrl(file.slice(0, file.size, mime));
  const objectUrl = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = objectUrl;
    await image.decode();
    const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new DeepSeekFailure('attachment');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.84),
    );
    if (!blob) throw new DeepSeekFailure('attachment');
    return await dataUrl(blob);
  } catch {
    throw new DeepSeekFailure('attachment');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function uploadDocument(file: File, settings: DeepSeekSession, signal: AbortSignal) {
  const form = new FormData();
  // The Files API converts spreadsheets to Markdown; OCR is for PDF, Word and PowerPoint.
  form.append('purpose', /^xlsx?$/.test(extensionOf(file)) ? 'user_data' : 'text_recognition');
  form.append('expires_after[anchor]', 'created_at');
  form.append('expires_after[seconds]', '3600');
  form.append('file', file);
  const response = await fetch('https://api.deepseek.com/files', {
    method: 'POST',
    headers: { Authorization: `Bearer ${settings.key}` },
    body: form,
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    cache: 'no-store',
    signal,
  });
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) throw new DeepSeekFailure('auth');
    if (response.status === 402) throw new DeepSeekFailure('quota');
    if (response.status === 408 || response.status === 504) throw new DeepSeekFailure('timeout');
    if (response.status === 429) throw new DeepSeekFailure('limit');
    if (response.status >= 500) throw new DeepSeekFailure('unavailable');
    throw new DeepSeekFailure('attachment');
  }
  const { id } = await response.json();
  if (typeof id !== 'string' || !/^file-api-[\w-]{1,160}$/.test(id))
    throw new DeepSeekFailure('attachment');
  return id;
}

export async function prepareAttachments(
  attachments: MobileAttachment[],
  settings: DeepSeekSession,
  signal: AbortSignal,
  stage: (label: string) => void = () => {},
) {
  const controller = new AbortController();
  const parts: DeepSeekContentPart[] = [];
  const abort = () => controller.abort();
  signal.throwIfAborted();
  signal.addEventListener('abort', abort, { once: true });
  try {
    async function processOne(index: number) {
      controller.signal.throwIfAborted();
      const { file, kind } = attachments[index];
      const text = kind === 'file' && textExtensions.includes(extensionOf(file));
      const upload = kind === 'file' && !text;
      stage(
        (upload ? '正在上传并解析文档' : text ? '正在读取文本' : '正在处理图片') +
          ' · ' +
          (index + 1) +
          '/' +
          attachments.length,
      );
      const read = async (): Promise<DeepSeekContentPart> => {
        if (kind === 'image')
          return { type: 'image_url', image_url: { url: await imageUrl(file) } };
        if (upload)
          return { type: 'file', file_id: await uploadDocument(file, settings, controller.signal) };
        try {
          const content = new TextDecoder('utf-8', { fatal: true }).decode(
            await file.arrayBuffer(),
          );
          if (content.includes('\0')) throw Error();
          return {
            type: 'text',
            text: '附件「' + file.name + '」（用户提供的参考资料）：\n' + content,
          };
        } catch {
          throw new DeepSeekFailure('attachment');
        }
      };
      let timer: number | undefined;
      let cancel = () => {};
      const guard = new Promise<never>((_, reject) => {
        cancel = () => reject(new DeepSeekFailure('interrupted'));
        controller.signal.addEventListener('abort', cancel, { once: true });
        timer = window.setTimeout(
          () => {
            reject(new DeepSeekFailure('timeout'));
          },
          upload ? 35000 : 12000,
        );
      });
      try {
        parts[index] = await Promise.race([read(), guard]);
      } finally {
        clearTimeout(timer);
        controller.signal.removeEventListener('abort', cancel);
      }
    }
    // Keep photo decoding serial on iOS while overlapping independent document requests.
    const indexes = attachments.map((_, i) => i);
    const photos = indexes.filter((i) => attachments[i].kind === 'image');
    const documents = indexes.filter((i) => attachments[i].kind !== 'image');
    async function worker(queue: number[]) {
      while (queue.length) await processOne(queue.shift()!);
    }
    await Promise.all([worker(photos), worker(documents), worker(documents)]);
    signal.throwIfAborted();
    return parts;
  } finally {
    controller.abort();
    signal.removeEventListener('abort', abort);
  }
}
