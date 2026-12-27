import {
  Children,
  Fragment,
  isValidElement,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ComponentProps,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { CalendarDays, Check } from 'lucide-react';
import { formatDate, localDate } from '../../src/domain/dates';
import { FogMonthCalendar } from './CalendarDatePicker';
import './workbench.css';
import './ios-pickers.css';

export function isIosDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  if (typeof location !== 'undefined') {
    const param = new URLSearchParams(location.search).get('platform');
    if (param === 'android') return false;
    if (param === 'ios') return true;
  }
  const cap = (window as unknown as { Capacitor?: { getPlatform?: () => string } }).Capacitor;
  if (cap?.getPlatform) {
    return cap.getPlatform() === 'ios';
  }
  const ua = navigator.userAgent || '';
  return (
    /iPhone|iPad|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

/** True on Android APK, Android browsers, and desktop preview; false on genuine iOS/iPadOS. */
export function useCustomIosPickers(): boolean {
  return !isIosDevice();
}

type PickerSheetProps = {
  title: string;
  leftLabel?: string;
  rightLabel?: string;
  onLeft?: () => void;
  onRight?: () => void;
  onClose: () => void;
  children: ReactNode | ((close: (after?: () => void) => void) => ReactNode);
};

function IosPickerSheetOpen({
  title,
  leftLabel = '取消',
  rightLabel,
  onLeft,
  onRight,
  onClose,
  children,
}: PickerSheetProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const scrimRef = useRef<HTMLDivElement>(null);
  const afterCloseRef = useRef<(() => void) | undefined>(undefined);
  const dragRef = useRef<{
    id: number;
    startY: number;
    startTime: number;
    reduced: boolean;
  } | null>(null);
  const [closing, setClosing] = useState(false);

  // Mirror MobileSheet lifecycle verbatim: mount fresh -> showModal() -> exit animation -> unmount.
  useLayoutEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (!dlg.open) dlg.showModal();
  }, []);

  function dismiss(after?: () => void) {
    if (closing || !panelRef.current) return;
    afterCloseRef.current = after;
    const { transform, opacity } = getComputedStyle(panelRef.current);
    panelRef.current.style.setProperty('--workbench-exit-transform', transform);
    panelRef.current.style.setProperty('--workbench-exit-opacity', opacity);
    if (scrimRef.current) {
      scrimRef.current.style.setProperty(
        '--workbench-exit-opacity',
        getComputedStyle(scrimRef.current).opacity,
      );
    }
    setClosing(true);
  }

  useEffect(() => {
    const onBack = (e: Event) => {
      if (closing) return;
      e.preventDefault();
      dismiss();
    };
    window.addEventListener('wb-android-back', onBack);
    return () => window.removeEventListener('wb-android-back', onBack);
  }, [closing]);

  function startDrag(event: PointerEvent<HTMLDivElement>) {
    if (closing || !event.isPrimary || event.button !== 0) return;
    if ((event.target as HTMLElement)?.closest('button')) return;
    if (panelRef.current?.getAnimations().some((a) => a.playState === 'running')) return;
    dragRef.current = {
      id: event.pointerId,
      startY: event.clientY,
      startTime: event.timeStamp,
      reduced:
        matchMedia('(prefers-reduced-motion: reduce)').matches ||
        document.documentElement.hasAttribute('data-reduced-motion') ||
        document.documentElement.dataset.pageTransition === 'off',
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    const g = dragRef.current;
    if (!g || g.id !== event.pointerId || g.reduced || !panelRef.current) return;
    const offset = Math.max(0, event.clientY - g.startY);
    panelRef.current.style.transition = 'none';
    panelRef.current.style.transform = `translateY(${offset}px)`;
    if (scrimRef.current) {
      scrimRef.current.style.transition = 'none';
      scrimRef.current.style.opacity = String(
        1 - Math.min(1, offset / Math.max(1, panelRef.current.offsetHeight)),
      );
    }
  }

  function finishDrag(event: PointerEvent<HTMLDivElement>, cancelled: boolean) {
    const g = dragRef.current;
    if (!g || g.id !== event.pointerId || !panelRef.current) return;
    dragRef.current = null;
    const distance = event.clientY - g.startY;
    if (
      !cancelled &&
      (distance >= 90 ||
        (distance >= 36 && distance / Math.max(1, event.timeStamp - g.startTime) > 0.55))
    ) {
      dismiss();
      return;
    }
    panelRef.current.style.transition = 'transform 240ms var(--ease-ios-decel)';
    panelRef.current.style.transform = 'translateY(0)';
    if (scrimRef.current) {
      scrimRef.current.style.transition = 'opacity 240ms var(--ease-ios-decel)';
      scrimRef.current.style.opacity = '1';
    }
  }

  return createPortal(
    <dialog
      ref={dialogRef}
      className="workbench-sheet ios-picker-dialog"
      data-kind="ios-picker"
      data-swipe="true"
      data-closing={closing || undefined}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        dismiss();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) dismiss();
      }}
    >
      <div ref={scrimRef} className="workbench-sheet-scrim" aria-hidden="true" />
      <div
        ref={panelRef}
        className="workbench-sheet-panel ios-picker-sheet"
        role="document"
        onAnimationEnd={(e) => {
          if (!closing || e.currentTarget !== e.target) return;
          dialogRef.current?.close();
          onClose();
          afterCloseRef.current?.();
          afterCloseRef.current = undefined;
        }}
      >
        <div
          className="ios-picker-drag-zone"
          onPointerDown={startDrag}
          onPointerMove={moveDrag}
          onPointerUp={(e) => finishDrag(e, false)}
          onPointerCancel={(e) => finishDrag(e, true)}
          onLostPointerCapture={(e) => finishDrag(e, true)}
        >
          <div className="workbench-sheet-grip" aria-hidden="true">
            <span />
          </div>
          <div className="ios-picker-header">
            <button
              type="button"
              className="ios-picker-btn is-left"
              onClick={() => dismiss(onLeft)}
            >
              {leftLabel}
            </button>
            <h3 className="ios-picker-title">{title}</h3>
            {rightLabel ? (
              <button
                type="button"
                className="ios-picker-btn is-right"
                onClick={() => dismiss(onRight)}
              >
                {rightLabel}
              </button>
            ) : (
              <span />
            )}
          </div>
        </div>
        {typeof children === 'function' ? children(dismiss) : children}
      </div>
    </dialog>,
    document.body,
  );
}

function IosPickerSheet({ open, ...rest }: PickerSheetProps & { open: boolean }) {
  if (!open) return null;
  return <IosPickerSheetOpen {...rest} />;
}

// ---------- Option Parser for PlatformSelect ----------

type SelectOptionItem = {
  value: string;
  label: string;
  disabled: boolean;
  hidden: boolean;
  index: number;
};
type SelectGroup = { label?: string; items: SelectOptionItem[] };

function flattenText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(flattenText).join('');
  if (isValidElement<{ children?: ReactNode }>(node)) return flattenText(node.props.children);
  return '';
}

function parseSelectGroups(children: ReactNode): { groups: SelectGroup[]; flat: SelectOptionItem[] } {
  const groups: SelectGroup[] = [];
  const flat: SelectOptionItem[] = [];
  let ungrouped: SelectOptionItem[] = [];

  const flushUngrouped = () => {
    if (ungrouped.length) {
      groups.push({ items: ungrouped });
      ungrouped = [];
    }
  };

  const walk = (node: ReactNode, inGroup?: SelectOptionItem[]) => {
    Children.forEach(node, (child) => {
      if (!isValidElement(child)) return;
      const el = child as ReactElement<{
        value?: string | number;
        label?: string;
        disabled?: boolean;
        hidden?: boolean;
        children?: ReactNode;
      }>;
      if (el.type === Fragment) {
        walk(el.props.children, inGroup);
      } else if (el.type === 'optgroup') {
        flushUngrouped();
        const items: SelectOptionItem[] = [];
        walk(el.props.children, items);
        if (items.length) groups.push({ label: el.props.label, items });
      } else if (el.type === 'option') {
        const label = flattenText(el.props.children).trim();
        const value = el.props.value !== undefined ? String(el.props.value) : label;
        const item: SelectOptionItem = {
          value,
          label,
          disabled: Boolean(el.props.disabled),
          hidden: Boolean(el.props.hidden),
          index: flat.length,
        };
        flat.push(item);
        if (inGroup) inGroup.push(item);
        else ungrouped.push(item);
      }
    });
  };

  walk(children);
  flushUngrouped();
  return { groups, flat };
}

function SelectOptionList({
  groups,
  current,
  ariaLabel,
  onPick,
}: {
  groups: SelectGroup[];
  current: string;
  ariaLabel?: string;
  onPick: (item: SelectOptionItem) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const selectedRef = useRef<HTMLButtonElement>(null);

  // Position scroll synchronously before first paint — zero frame-1 reflow during slide-in!
  useLayoutEffect(() => {
    const container = scrollRef.current;
    const item = selectedRef.current;
    if (!container || !item) return;
    const targetTop = item.offsetTop - (container.clientHeight - item.offsetHeight) / 2;
    if (targetTop > 0) container.scrollTop = targetTop;
  }, []);

  return (
    <div ref={scrollRef} className="ios-select-scroll" role="listbox" aria-label={ariaLabel || '选项'}>
      {groups.map((g, gi) => {
        const visibleItems = g.items.filter((i) => !i.hidden);
        if (!visibleItems.length) return null;
        return (
          <div key={g.label ?? gi}>
            {g.label && <div className="ios-select-group-label">{g.label}</div>}
            <div className="ios-select-card">
              {visibleItems.map((item) => {
                const isSelected = item.value === current && current !== '';
                return (
                  <button
                    key={`${item.index}-${item.value}`}
                    ref={isSelected ? selectedRef : undefined}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    disabled={item.disabled}
                    className={`ios-select-option ${isSelected ? 'is-selected' : ''}`}
                    onClick={() => onPick(item)}
                  >
                    <span className="ios-select-option-text">{item.label}</span>
                    {isSelected && <Check size={17} strokeWidth={2.4} />}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function PlatformSelect({
  overlay = false,
  className,
  children,
  value,
  defaultValue,
  onChange,
  disabled,
  name,
  'aria-label': ariaLabel,
  ...rest
}: ComponentProps<'select'> & { overlay?: boolean }) {
  const custom = useCustomIosPickers();
  const controlled = value !== undefined;
  const [inner, setInner] = useState(() => String(defaultValue ?? ''));
  const [open, setOpen] = useState(false);
  const current = controlled ? String(value ?? '') : inner;

  const { groups, flat } = useMemo(() => parseSelectGroups(children), [children]);

  if (!custom) {
    return (
      <select
        {...rest}
        className={className}
        name={name}
        aria-label={ariaLabel}
        value={controlled ? value : undefined}
        defaultValue={controlled ? undefined : defaultValue}
        disabled={disabled}
        onChange={onChange}
      >
        {children}
      </select>
    );
  }

  const chosen = flat.find((o) => o.value === current) ?? flat.find((o) => !o.hidden) ?? flat[0];
  const triggerClass = overlay
    ? `ios-picker-overlay ${className ?? ''}`.trim()
    : `ios-select-trigger ${className ?? ''}`.trim();

  function pick(item: SelectOptionItem) {
    if (item.disabled) return;
    if (!controlled) setInner(item.value);
    if (onChange) {
      const fakeTarget = {
        value: item.value,
        name: name ?? '',
        selectedIndex: item.index,
        disabled: Boolean(disabled),
        isConnected: true,
        blur() {},
      };
      onChange({
        target: fakeTarget,
        currentTarget: fakeTarget,
      } as unknown as ChangeEvent<HTMLSelectElement>);
    }
  }

  return (
    <>
      {name && <input type="hidden" name={name} value={current} />}
      <button
        type="button"
        className={triggerClass}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (!disabled) setOpen(true);
        }}
      >
        {!overlay && <span>{chosen?.label ?? ''}</span>}
      </button>
      <IosPickerSheet
        open={open}
        title={ariaLabel || '请选择'}
        leftLabel="取消"
        onClose={() => setOpen(false)}
      >
        {(close) => (
          <SelectOptionList
            groups={groups}
            current={current}
            ariaLabel={ariaLabel}
            onPick={(item) => close(() => pick(item))}
          />
        )}
      </IosPickerSheet>
    </>
  );
}

// ---------- iOS 2-Column Time Wheel Picker ----------

const HOURS = Array.from({ length: 24 }, (_, i) => i);
const MINUTES = Array.from({ length: 60 }, (_, i) => i);
const ITEM_HEIGHT = 44;

function WheelColumn({
  values,
  selected,
  format,
  onSelect,
}: {
  values: number[];
  selected: number;
  format: (v: number) => string;
  onSelect: (v: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const programmatic = useRef(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const idx = Math.max(0, values.indexOf(selected));
    const target = idx * ITEM_HEIGHT;
    if (Math.abs(el.scrollTop - target) > 1) {
      programmatic.current = true;
      el.scrollTop = target;
      requestAnimationFrame(() => {
        programmatic.current = false;
      });
    }
  }, [selected, values]);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  function handleScroll() {
    if (programmatic.current) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      const el = ref.current;
      if (!el) return;
      const idx = Math.max(0, Math.min(values.length - 1, Math.round(el.scrollTop / ITEM_HEIGHT)));
      const next = values[idx];
      if (next !== selected) onSelect(next);
    }, 60);
  }

  return (
    <div ref={ref} className="ios-wheel-col" onScroll={handleScroll}>
      <div className="ios-wheel-pad" aria-hidden="true" />
      {values.map((v, idx) => (
        <button
          key={v}
          type="button"
          className={`ios-wheel-item ${v === selected ? 'is-active' : ''}`}
          onClick={() => {
            onSelect(v);
            ref.current?.scrollTo({ top: idx * ITEM_HEIGHT, behavior: 'smooth' });
          }}
        >
          {format(v)}
        </button>
      ))}
      <div className="ios-wheel-pad" aria-hidden="true" />
    </div>
  );
}

export function PlatformTimeInput({
  overlay = false,
  durationMode = false,
  className,
  value,
  defaultValue,
  onChange,
  disabled,
  required,
  min,
  max,
  name,
  'aria-label': ariaLabel,
  ...rest
}: Omit<ComponentProps<'input'>, 'type'> & { overlay?: boolean; durationMode?: boolean }) {
  const custom = useCustomIosPickers();
  const controlled = value !== undefined;
  const [inner, setInner] = useState(() => String(defaultValue ?? ''));
  const [open, setOpen] = useState(false);
  const current = controlled ? String(value ?? '') : inner;

  const parseHM = (val: string): [number, number] => {
    const m = /^(\d{1,2}):(\d{2})/.exec(val);
    if (m) return [Math.min(23, Math.max(0, +m[1])), Math.min(59, Math.max(0, +m[2]))];
    if (durationMode) return [0, 25];
    const now = new Date();
    return [now.getHours(), now.getMinutes()];
  };

  const [draftH, setDraftH] = useState(() => parseHM(current)[0]);
  const [draftM, setDraftM] = useState(() => parseHM(current)[1]);

  if (!custom) {
    return (
      <input
        {...rest}
        type="time"
        className={className}
        name={name}
        aria-label={ariaLabel}
        required={required}
        disabled={disabled}
        min={min}
        max={max}
        value={controlled ? value : undefined}
        defaultValue={controlled ? undefined : defaultValue}
        onChange={onChange}
      />
    );
  }

  function emit(next: string) {
    if (!controlled) setInner(next);
    if (onChange) {
      const fake = { value: next, name: name ?? '', validity: { valid: true } };
      onChange({ target: fake, currentTarget: fake } as unknown as ChangeEvent<HTMLInputElement>);
    }
  }

  function openSheet() {
    if (disabled) return;
    const [h, m] = parseHM(current);
    setDraftH(h);
    setDraftM(m);
    setOpen(true);
  }

  function confirm() {
    let h = draftH;
    let m = draftM;
    if (durationMode && h === 0 && m === 0) m = 1;
    let formatted = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    if (min && typeof min === 'string' && formatted < min) formatted = min.slice(0, 5);
    if (max && typeof max === 'string' && formatted > max) formatted = max.slice(0, 5);
    emit(formatted);
  }

  const triggerClass = overlay
    ? `ios-picker-overlay ${className ?? ''}`.trim()
    : `ios-time-trigger ${className ?? ''}`.trim();

  return (
    <>
      {name && <input type="hidden" name={name} value={current} />}
      <button
        type="button"
        className={triggerClass}
        aria-label={ariaLabel || '选择时间'}
        disabled={disabled}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          openSheet();
        }}
      >
        {!overlay && <span>{current || '--:--'}</span>}
      </button>
      <IosPickerSheet
        open={open}
        title={ariaLabel || (durationMode ? '选择时长' : '选择时间')}
        leftLabel="取消"
        rightLabel="确定"
        onRight={confirm}
        onClose={() => setOpen(false)}
      >
        {(close) => (
          <>
            <div className="ios-wheel-card">
              <div className="ios-wheel-stage">
                <div className="ios-wheel-band" aria-hidden="true" />
                <WheelColumn
                  values={HOURS}
                  selected={draftH}
                  format={(v) => (durationMode ? `${v} 小时` : String(v).padStart(2, '0'))}
                  onSelect={setDraftH}
                />
                <span className="ios-wheel-colon" aria-hidden="true">
                  {durationMode ? '' : ':'}
                </span>
                <WheelColumn
                  values={MINUTES}
                  selected={draftM}
                  format={(v) => (durationMode ? `${v} 分钟` : String(v).padStart(2, '0'))}
                  onSelect={setDraftM}
                />
              </div>
            </div>
            <div className="ios-wheel-footer">
              {durationMode ? (
                [15, 25, 45, 60].map((mins) => (
                  <button
                    key={mins}
                    type="button"
                    className="ios-wheel-chip"
                    onClick={() => {
                      setDraftH(Math.floor(mins / 60));
                      setDraftM(mins % 60);
                    }}
                  >
                    {mins >= 60 ? `${mins / 60} 小时` : `${mins} 分钟`}
                  </button>
                ))
              ) : (
                <>
                  <button
                    type="button"
                    className="ios-wheel-chip"
                    onClick={() => {
                      const now = new Date();
                      setDraftH(now.getHours());
                      setDraftM(now.getMinutes());
                    }}
                  >
                    当前时刻
                  </button>
                  <button
                    type="button"
                    className="ios-wheel-chip"
                    onClick={() => {
                      setDraftM(Math.floor(draftM / 15) * 15);
                    }}
                  >
                    整刻
                  </button>
                  {!required && current && (
                    <button
                      type="button"
                      className="ios-wheel-chip"
                      onClick={() => close(() => emit(''))}
                    >
                      清除
                    </button>
                  )}
                </>
              )}
            </div>
          </>
        )}
      </IosPickerSheet>
    </>
  );
}

// ---------- iOS Calendar Date Sheet ----------

export function PlatformDateInput({
  className,
  value,
  defaultValue,
  onChange,
  disabled,
  required,
  min,
  max,
  name,
  'aria-label': ariaLabel,
  ...rest
}: Omit<ComponentProps<'input'>, 'type'>) {
  const custom = useCustomIosPickers();
  const controlled = value !== undefined;
  const [inner, setInner] = useState(() => String(defaultValue ?? ''));
  const [open, setOpen] = useState(false);
  const current = controlled ? String(value ?? '') : inner;
  const today = localDate(new Date());
  const anchor = current && current.length === 10 ? current : today;
  const [browseYm, setBrowseYm] = useState<[number, number]>(() => [
    Number(anchor.slice(0, 4)),
    Number(anchor.slice(5, 7)),
  ]);

  if (!custom) {
    return (
      <input
        {...rest}
        type="date"
        className={className}
        name={name}
        aria-label={ariaLabel}
        required={required}
        disabled={disabled}
        min={min}
        max={max}
        value={controlled ? value : undefined}
        defaultValue={controlled ? undefined : defaultValue}
        onChange={onChange}
      />
    );
  }

  function emit(next: string) {
    if (min && typeof min === 'string' && next && next < min) return;
    if (max && typeof max === 'string' && next && next > max) return;
    if (!controlled) setInner(next);
    if (onChange) {
      const fake = { value: next, name: name ?? '', validity: { valid: true } };
      onChange({ target: fake, currentTarget: fake } as unknown as ChangeEvent<HTMLInputElement>);
    }
  }

  function stepMonth(delta: number) {
    setBrowseYm(([y, m]) => {
      const nextM = m + delta;
      if (nextM < 1) return [Math.max(1900, y - 1), 12];
      if (nextM > 12) return [y + 1, 1];
      return [y, nextM];
    });
  }

  return (
    <>
      {name && <input type="hidden" name={name} value={current} />}
      <button
        type="button"
        className={`ios-date-pill ${className ?? ''}`.trim()}
        aria-label={ariaLabel || '选择日期'}
        disabled={disabled}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (disabled) return;
          const base = current && current.length === 10 ? current : today;
          setBrowseYm([Number(base.slice(0, 4)), Number(base.slice(5, 7))]);
          setOpen(true);
        }}
      >
        <CalendarDays size={15} aria-hidden="true" />
        <span>{current && current.length === 10 ? formatDate(current) : '选择日期'}</span>
      </button>
      <IosPickerSheet
        open={open}
        title={ariaLabel || '选择日期'}
        leftLabel="关闭"
        rightLabel="今天"
        onRight={() => emit(today)}
        onClose={() => setOpen(false)}
      >
        {(close) => (
          <div className="ios-date-sheet-body">
            <div className="ios-date-calendar-card">
              <FogMonthCalendar
                mode="day"
                browseYm={browseYm}
                onBrowse={setBrowseYm}
                onStepMonth={stepMonth}
                today={today}
                selected={current}
                maxDate={typeof max === 'string' ? max : undefined}
                onSelect={(day) => {
                  if (typeof min === 'string' && day < min) return;
                  close(() => emit(day));
                }}
              />
            </div>
            {!required && current && (
              <div className="ios-date-sheet-actions">
                <button
                  type="button"
                  className="ios-wheel-chip"
                  onClick={() => close(() => emit(''))}
                >
                  清除日期
                </button>
              </div>
            )}
          </div>
        )}
      </IosPickerSheet>
    </>
  );
}
