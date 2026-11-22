import { animate } from 'motion/react';
import { ImagePlus, Minus, Mouse, Plus, RotateCcw } from 'lucide-react';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from 'react';
import { accountApi, type AccountProfile } from '../data/session';
import { errorMessage } from '../state';
import { useMotionPreference } from './motion';
import { Modal } from './Modal';

type Crop = { zoom: number; x: number; y: number };
const centered: Crop = { zoom: 1, x: 0.5, y: 0.5 };
const unit = (value: number) => Math.max(0, Math.min(1, value));
const pictureSize = 256;
const maxZoom = 3;
const zoomStep = 0.01;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
// Motion Prompt #062, Shohei Ohtaki (MIT). The demo's return uses 350ms and easeInOutCubic.
const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);

export async function loadAvatar(file: File) {
  if (file.size === 0 || file.size > 5 * 1024 * 1024) throw new Error('头像文件须在 5 MB 以内');
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const header = String.fromCharCode(...bytes);
  const png = header.startsWith('\x89PNG\r\n\x1a\n');
  const jpg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  const webp = header.startsWith('RIFF') && header.slice(8) === 'WEBP';
  if (!png && !jpg && !webp) throw new Error('头像只支持 PNG、JPG 和 WebP');
  const image = await createImageBitmap(file).catch(() => {
    throw new Error('无法解码所选图片');
  });
  if (Math.max(image.width, image.height) > 4096) {
    image.close();
    throw new Error('头像图片边长须在 4096 像素以内');
  }
  return image;
}

function cropBox(image: ImageBitmap, crop: Crop) {
  const size = Math.min(image.width, image.height) / crop.zoom;
  const maxX = image.width - size;
  const maxY = image.height - size;
  return { left: maxX * crop.x, top: maxY * crop.y, size, maxX, maxY };
}

export function AvatarCrop({
  image,
  close,
  replace,
  replacing,
  replaceError,
  onSaved,
}: {
  image: ImageBitmap;
  close: () => void;
  replace: (file: File) => void;
  replacing: boolean;
  replaceError: string;
  onSaved: (profile: AccountProfile) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const drag = useRef<{ id: number; x: number; y: number; crop: Crop } | undefined>(undefined);
  const resetMotion = useRef<{ stop: () => void } | undefined>(undefined);
  const [crop, setCrop] = useState(centered);
  const [dragging, setDragging] = useState(false);
  const [sliderActive, setSliderActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const reduced = useMotionPreference();
  const locked = busy || replacing;

  useLayoutEffect(() => {
    resetMotion.current?.stop();
    setCrop(centered);
    setError('');
    return () => resetMotion.current?.stop();
  }, [image]);

  useLayoutEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (!context) return;
    const { left, top, size } = cropBox(image, crop);
    context.clearRect(0, 0, pictureSize, pictureSize);
    context.drawImage(image, left, top, size, size, 0, 0, pictureSize, pictureSize);
  }, [image, crop]);

  function changeZoom(zoom: number | ((previous: number) => number), anchorX = 0.5, anchorY = 0.5) {
    resetMotion.current?.stop();
    setCrop((previous) => {
      const value = typeof zoom === 'number' ? zoom : zoom(previous.zoom);
      const next = Math.max(1, Math.min(maxZoom, Math.round(value / zoomStep) * zoomStep));
      if (next === previous.zoom) return previous;
      const oldBox = cropBox(image, previous);
      const newBox = cropBox(image, { ...previous, zoom: next });
      return {
        zoom: next,
        x: newBox.maxX
          ? unit((oldBox.left + (oldBox.size - newBox.size) * anchorX) / newBox.maxX)
          : 0.5,
        y: newBox.maxY
          ? unit((oldBox.top + (oldBox.size - newBox.size) * anchorY) / newBox.maxY)
          : 0.5,
      };
    });
  }

  useEffect(() => {
    const element = canvas.current;
    if (!element || locked) return;
    const wheel = (event: WheelEvent) => {
      if (!event.deltaY || drag.current) return;
      event.preventDefault();
      const box = element.getBoundingClientRect();
      const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
      changeZoom(
        (zoom) => zoom * Math.exp(-delta * 0.002),
        unit((event.clientX - box.left) / box.width),
        unit((event.clientY - box.top) / box.height),
      );
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  }, [image, locked]);

  function pan(original: Crop, dx: number, dy: number) {
    const { left, top, size, maxX, maxY } = cropBox(image, original);
    setCrop({
      zoom: original.zoom,
      x: maxX ? unit((left - dx * size) / maxX) : 0.5,
      y: maxY ? unit((top - dy * size) / maxY) : 0.5,
    });
  }

  function startDrag(event: PointerEvent<HTMLCanvasElement>) {
    if (event.button !== 0 || locked || drag.current) return;
    resetMotion.current?.stop();
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, crop };
    setDragging(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function finishDrag(event: PointerEvent<HTMLCanvasElement>) {
    if (drag.current?.id !== event.pointerId) return;
    drag.current = undefined;
    setDragging(false);
  }

  function reset() {
    resetMotion.current?.stop();
    if (reduced) {
      setCrop(centered);
      return;
    }
    resetMotion.current = animate(0, 1, {
      duration: 0.35,
      ease: easeInOutCubic,
      onUpdate: (t) =>
        setCrop({ zoom: lerp(crop.zoom, 1, t), x: lerp(crop.x, 0.5, t), y: lerp(crop.y, 0.5, t) }),
    });
  }

  async function save() {
    resetMotion.current?.stop();
    const data = canvas.current?.toDataURL('image/png').split(',')[1];
    if (!data) return;
    setBusy(true);
    setError('');
    try {
      onSaved(await accountApi.avatar(data));
      close();
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="调整头像" close={close} busy={locked} className="profile-avatar-modal" elastic>
      <div className="modal-scroll profile-crop stable-scroll">
        <p className="profile-crop-description">拖动图片调整位置，缩放至合适大小</p>
        <canvas
          ref={canvas}
          width={pictureSize}
          height={pictureSize}
          aria-label="头像裁剪预览"
          tabIndex={0}
          data-dragging={dragging}
          onPointerDown={startDrag}
          onPointerMove={(event) => {
            const start = drag.current;
            if (!start || start.id !== event.pointerId || locked) return;
            const box = event.currentTarget.getBoundingClientRect();
            pan(
              start.crop,
              (event.clientX - start.x) / box.width,
              (event.clientY - start.y) / box.height,
            );
          }}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
          onLostPointerCapture={finishDrag}
          onKeyDown={(event) => {
            const moves: Record<string, [number, number]> = {
              ArrowUp: [0, -0.04],
              ArrowDown: [0, 0.04],
              ArrowLeft: [-0.04, 0],
              ArrowRight: [0.04, 0],
            };
            const move = moves[event.key];
            if (!move || locked) return;
            event.preventDefault();
            resetMotion.current?.stop();
            pan(crop, ...move);
          }}
        />
        <span className="profile-crop-hint">
          <Mouse size={16} aria-hidden="true" />
          拖动照片以调整 · 滚轮缩放
        </span>
        <div className="avatar-zoom">
          <button
            type="button"
            className="icon-button"
            aria-label="缩小头像"
            disabled={locked || crop.zoom <= 1}
            onClick={() => changeZoom((zoom) => zoom - 0.1)}
          >
            <Minus size={18} />
          </button>
          <div
            className="avatar-slider"
            data-active={sliderActive}
            style={{ '--zoom-progress': `${(crop.zoom - 1) * 50}%` } as CSSProperties}
          >
            <input
              type="range"
              aria-label="缩放"
              aria-valuetext={`${Math.round(crop.zoom * 100)}%`}
              min="1"
              max={maxZoom}
              step={zoomStep}
              value={crop.zoom}
              disabled={locked}
              onChange={(event) => changeZoom(event.currentTarget.valueAsNumber)}
              onPointerDown={() => setSliderActive(true)}
              onPointerUp={() => setSliderActive(false)}
              onPointerCancel={() => setSliderActive(false)}
              onLostPointerCapture={() => setSliderActive(false)}
              onBlur={() => setSliderActive(false)}
            />
            <div className="avatar-slider-rail" aria-hidden="true">
              <span className="avatar-slider-fill" />
              <span className="avatar-slider-thumb">
                <span className="avatar-slider-value">{Math.round(crop.zoom * 100)}%</span>
              </span>
            </div>
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="放大头像"
            disabled={locked || crop.zoom >= maxZoom}
            onClick={() => changeZoom((zoom) => zoom + 0.1)}
          >
            <Plus size={18} />
          </button>
        </div>
        {(error || replaceError) && (
          <p role="alert" className="form-error">
            {error || replaceError}
          </p>
        )}
      </div>
      <footer className="modal-footer profile-crop-footer">
        <div className="button-group">
          <input
            type="file"
            ref={picker}
            className="sr-only"
            tabIndex={-1}
            aria-label="更换头像图片"
            accept="image/png,image/jpeg,image/webp"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file) replace(file);
            }}
          />
          <button
            type="button"
            className="text-button"
            disabled={locked}
            onClick={() => picker.current?.click()}
          >
            <ImagePlus size={16} />
            更换图片
          </button>
          <button type="button" className="text-button" disabled={locked} onClick={reset}>
            <RotateCcw size={16} />
            重置
          </button>
        </div>
        <div className="button-group">
          <button type="button" disabled={locked} onClick={close}>
            取消
          </button>
          <button type="button" className="primary" disabled={locked} onClick={() => void save()}>
            保存头像
          </button>
        </div>
      </footer>
    </Modal>
  );
}
