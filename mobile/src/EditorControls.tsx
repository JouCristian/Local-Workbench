import {
  Children,
  Fragment,
  isValidElement,
  useLayoutEffect,
  useState,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from 'react';
import { ChevronsUpDown, X } from 'lucide-react';
import { focusAssistantComposer } from './assistant-keyboard';
import { FogSwap } from './FogSwap';
import { PlatformSelect } from './IosPickers';

function flattenNodeText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(flattenNodeText).join('');
  if (isValidElement<{ children?: ReactNode }>(node)) return flattenNodeText(node.props.children);
  return '';
}

function collectSelectOptions(
  node: ReactNode,
  out: Array<{ value: string; label: string }> = [],
): Array<{ value: string; label: string }> {
  Children.forEach(node, (child) => {
    if (!isValidElement(child)) return;
    const el = child as ReactElement<{ value?: string | number; children?: ReactNode }>;
    if (el.type === 'option') {
      const label = flattenNodeText(el.props.children).trim();
      const val = el.props.value !== undefined ? String(el.props.value) : label;
      out.push({ value: val, label });
    } else if (el.type === 'optgroup' || el.type === Fragment) {
      collectSelectOptions(el.props.children, out);
    }
  });
  return out;
}

export function FogSelect({
  className,
  children,
  value,
  defaultValue,
  onChange,
  disabled,
  ...rest
}: ComponentProps<'select'>) {
  const controlled = value !== undefined;
  const [innerValue, setInnerValue] = useState(() => String(defaultValue ?? ''));
  const currentValue = controlled ? String(value ?? '') : innerValue;
  const options = collectSelectOptions(children);
  const matched = options.find((opt) => opt.value === currentValue) ?? options[0];
  const displayLabel = matched?.label ?? '';

  return (
    <span
      className={className ? `fog-select ${className}` : 'fog-select'}
      data-disabled={disabled || undefined}
    >
      <span className="fog-select-label" aria-hidden="true">
        <FogSwap inline compact view={displayLabel || currentValue}>
          {displayLabel}
        </FogSwap>
      </span>
      <ChevronsUpDown size={15} className="fog-select-chevron" aria-hidden="true" />
      <PlatformSelect
        {...rest}
        overlay
        className="fog-select-native"
        value={controlled ? value : undefined}
        defaultValue={controlled ? undefined : defaultValue}
        disabled={disabled}
        onChange={(e) => {
          if (!controlled) setInnerValue(e.target.value);
          onChange?.(e);
        }}
      >
        {children}
      </PlatformSelect>
    </span>
  );
}

export function DurationPicker({
  name,
  value,
  max,
  label,
}: {
  name: string;
  value?: string | null;
  max: number;
  label: string;
}) {
  const [minutes, set] = useState(Number(value) || 0);
  const h = Math.floor(minutes / 60),
    m = minutes % 60;
  const showClear = minutes > 0;
  return (
    <div className="duration-row">
      <span className="schedule-field-label">{label}</span>
      <div className="duration-controls">
        <div className="duration-selects">
          <FogSelect
            name={name + '_hours'}
            aria-label={label + '小时'}
            value={h}
            onChange={(e) => set(Math.min(max, +e.target.value * 60 + m))}
          >
            {Array.from({ length: max / 60 + 1 }, (_, i) => (
              <option key={i} value={i}>
                {i} 小时
              </option>
            ))}
          </FogSelect>
          <FogSelect
            name={name + '_minutes'}
            aria-label={label + '分钟'}
            disabled={minutes === max}
            value={m}
            onChange={(e) => set(h * 60 + +e.target.value)}
          >
            {Array.from({ length: 60 }, (_, i) => (
              <option key={i} value={i}>
                {i} 分钟
              </option>
            ))}
          </FogSelect>
        </div>
        <span className="schedule-pill-clear-slot" data-visible={showClear || undefined}>
          <button
            type="button"
            className="schedule-pill-clear"
            tabIndex={showClear ? 0 : -1}
            aria-hidden={!showClear}
            aria-label={'清除' + label}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              set(0);
            }}
          >
            <X size={14} />
          </button>
        </span>
      </div>
    </div>
  );
}

export function useEditorKeyboard(ref: RefObject<HTMLFormElement | null>) {
  useLayoutEffect(() => {
    const form = ref.current,
      screen = form?.closest<HTMLElement>('.screen'),
      frame = screen?.closest<HTMLElement>('.app-frame'),
      vv = visualViewport;
    if (!form || !screen || !frame || !vv) return;
    let raised = false,
      initial = 0,
      height = 0,
      manual = false,
      raf = 0,
      timer = 0,
      field: HTMLInputElement | HTMLTextAreaElement | undefined;
    const motion = () =>
      matchMedia('(prefers-reduced-motion:reduce)').matches ? 'instant' : 'smooth';
    const reset = () => {
      clearTimeout(timer);
      frame.removeAttribute('data-editor-keyboard');
      frame.style.removeProperty('--editor-height');
      frame.style.removeProperty('--editor-pan');
      form.style.removeProperty('--editor-gap');
      raised = false;
      height = 0;
      field = undefined;
    };
    const update = () => {
      raf = 0;
      if (!height || vv.scale !== 1 || vv.height < 100) return;
      const cut = Math.max(0, height - vv.height);
      if (cut < 40 && (raised || document.activeElement !== field)) {
        if (!manual) screen.scrollTo({ top: initial, behavior: motion() });
        clearTimeout(timer);
        timer = window.setTimeout(reset, 450);
        return;
      }
      if (cut < 40) return;
      raised = true;
      clearTimeout(timer);
      form.style.setProperty('--editor-gap', cut + 'px');
      if (!manual && field && document.activeElement === field) {
        const bottom =
          field.getBoundingClientRect().bottom -
          screen.getBoundingClientRect().top +
          screen.scrollTop;
        const visible =
          vv.height - (screen.getBoundingClientRect().top - frame.getBoundingClientRect().top);
        const target = Math.max(0, bottom - visible + 24);
        if (target > screen.scrollTop + 1) screen.scrollTo({ top: target, behavior: motion() });
      }
    };
    const sync = () => {
      if (!height) return;
      frame.style.setProperty('--editor-pan', vv.offsetTop + 'px');
      if (!raf) raf = requestAnimationFrame(update);
    };
    const focus = (e: FocusEvent) => {
      const t = e.target;
      if (
        !(t instanceof HTMLTextAreaElement || t instanceof HTMLInputElement) ||
        !t.matches('textarea,input:not([type]),input[type=text],input[type=number]')
      )
        return;
      clearTimeout(timer);
      if (!height) {
        height = frame.getBoundingClientRect().height;
        initial = screen.scrollTop;
        frame.style.setProperty('--editor-height', height + 'px');
        frame.dataset.editorKeyboard = '';
      }
      field = t;
      manual = false;
      sync();
    };
    let point: Touch | undefined;
    const start = (e: TouchEvent) => {
      point = e.touches[0];
    };
    const interrupt = () => {
      if (height) manual = true;
      point = undefined;
    };
    const end = (e: TouchEvent) => {
      const t = e.target;
      if (
        !point ||
        !e.changedTouches[0] ||
        e.touches.length ||
        !e.cancelable ||
        document.activeElement === t ||
        !(t instanceof HTMLTextAreaElement || t instanceof HTMLInputElement) ||
        !t.matches('textarea,input:not([type]),input[type=text],input[type=number]')
      )
        return;
      if (!('standalone' in navigator || /iPhone|iPad|iPod/.test(navigator.userAgent))) return;
      e.preventDefault();
      focusAssistantComposer(t);
    };
    form.addEventListener('focusin', focus);
    form.addEventListener('focusout', sync);
    form.addEventListener('touchstart', start, { passive: true });
    form.addEventListener('touchend', end, { passive: false });
    screen.addEventListener('touchmove', interrupt, { passive: true });
    screen.addEventListener('wheel', interrupt, { passive: true });
    vv.addEventListener('resize', sync);
    vv.addEventListener('scroll', sync);
    return () => {
      cancelAnimationFrame(raf);
      reset();
      form.removeEventListener('focusin', focus);
      form.removeEventListener('focusout', sync);
      form.removeEventListener('touchstart', start);
      form.removeEventListener('touchend', end);
      screen.removeEventListener('touchmove', interrupt);
      screen.removeEventListener('wheel', interrupt);
      vv.removeEventListener('resize', sync);
      vv.removeEventListener('scroll', sync);
    };
  }, [ref]);
}
