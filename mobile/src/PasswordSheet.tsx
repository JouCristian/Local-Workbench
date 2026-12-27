import { useCallback, useLayoutEffect, useEffect, useState, useRef } from 'react';
import { OneStrokeCheck, prefersReducedMotionNow } from './AuthFlow';
import { MobileSheet } from './MobileSheet';
import { FogSwap } from './FogSwap';
import { RuleReveal } from './Planning';
import { useCloudAccount } from './cloud-auth';
import { SaveFeedbackContent, useSaveFeedback } from './SaveFeedback';
import { useMemoryFocus } from './use-memory-viewport';
import './password-sheet.css';

function PasswordInput({ name }: { name: string }) {
  const ref = useMemoryFocus<HTMLInputElement>();
  return (
    <input
      ref={ref}
      name={name}
      type="password"
      autoComplete="new-password"
      minLength={10}
      maxLength={128}
      required
    />
  );
}

type Grant = (password: string) => Promise<void>;
type Step = 'input' | 'waiting' | 'failure' | 'verified';
const message = (e: unknown) => (e instanceof Error ? e.message : '操作未完成，请稍后重试');
const pause = (ms: number) =>
  new Promise((resolve) => setTimeout(resolve, prefersReducedMotionNow() ? 60 : ms));

export function PasswordSheet({ email, onDismiss }: { email: string; onDismiss: () => void }) {
  const cloud = useCloudAccount();

  const save = useSaveFeedback();
  const grant = useRef<Grant | null>(null);
  const [verified, verify] = useState(false);
  const [sent, show] = useState(false);
  const [sending, send] = useState(false);
  const [error, warn] = useState('');
  const [cooldown, wait] = useState(0);
  const locked = !!save.phase || sending;
  useEffect(() => {
    if (!cooldown) return;
    const timer = setTimeout(() => wait((n) => Math.max(0, n - 1)), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);
  async function request() {
    if (locked || cooldown) return;
    send(true);
    warn('');
    try {
      await cloud.changePasswordStart();
      wait(60);
      show(true);
    } catch (e) {
      warn(message(e));
    } finally {
      send(false);
    }
  }
  return (
    <MobileSheet
      kind="password"
      title="修改密码"
      subtitle={verified ? '已验证身份' : '通过已绑定邮箱验证身份'}
      dismissDisabled={locked || sent}
      onDismiss={onDismiss}
    >
      {(close) => (
        <>
          <form
            className="me-cloud-form"
            onSubmit={async (event) => {
              event.preventDefault();
              if (locked || sent) return;
              if (!verified) {
                void request();
                return;
              }
              const fields = new FormData(event.currentTarget);
              const password = String(fields.get('password') ?? '');
              if (password !== fields.get('confirm')) {
                warn('两次输入的密码不一致。');
                return;
              }
              const apply = grant.current;
              if (!apply) return;
              warn('');
              try {
                await save.run(() => apply(password));
              } catch (e) {
                warn(message(e));
              }
            }}
          >
            <FogSwap compact view={verified ? 'new' : 'send'}>
              {verified ? (
                <fieldset className="pwd-fields" disabled={locked}>
                  <label>
                    新密码
                    <PasswordInput name="password" />
                  </label>
                  <label>
                    确认密码
                    <PasswordInput name="confirm" />
                  </label>
                  <p className="me-sheet-text">保存后，其他设备需要重新登录。</p>
                </fieldset>
              ) : (
                <div className="pwd-fields">
                  <label>
                    验证邮箱
                    <input value={email} readOnly />
                  </label>
                  <p className="me-sheet-text">将向你的已验证邮箱发送 6 位验证码，有效期 10 分钟。</p>
                </div>
              )}
            </FogSwap>
            <RuleReveal open={!sent && Boolean(error)}>
              <p role="alert" className="me-sheet-text">
                {error}
              </p>
            </RuleReveal>
            {verified ? (
              <button
                className="workbench-detail-button me-avatar-action"
                aria-label="保存新密码"
                data-feedback={save.phase ?? undefined}
                disabled={locked}
                type="submit"
              >
                <SaveFeedbackContent feedback={save} onFinished={() => close()}>
                  保存新密码
                </SaveFeedbackContent>
              </button>
            ) : (
              <button
                className="workbench-detail-button pwd-send"
                type="submit"
                disabled={sending || cooldown > 0}
                aria-busy={sending}
              >
                {sending ? (
                  <span role="status" aria-label="正在发送验证码" className="auth-spinner" />
                ) : cooldown ? (
                  '重新发送（' + cooldown + 's）'
                ) : (
                  '发送验证码'
                )}
              </button>
            )}
          </form>
          {sent && (
            <CodeDialog
              email={email}
              error={error}
              sending={sending}
              cooldown={cooldown}
              resend={request}
              accept={(fn) => {
                grant.current = fn;
                verify(true);
              }}
              dismiss={() => {
                show(false);
                warn('');
              }}
            />
          )}
        </>
      )}
    </MobileSheet>
  );
}

export function CodeDialog({
  action,
  email,
  error,
  sending,
  cooldown,
  resend,
  accept,
  dismiss,
}: {
  action?: { title: string; success: string; execute: (code: string) => Promise<void> };
  email: string;
  error: string;
  sending: boolean;
  cooldown: number;
  resend: () => void;
  accept: (grant: Grant) => void;
  dismiss: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useMemoryFocus<HTMLInputElement>();
  const [code, fill] = useState('');
  const [step, setStep] = useState<Step>('input');
  const [problem, warn] = useState('');
  const [closing, leave] = useState(false);
  const [done, finish] = useState(false);
  const drawn = useCallback(() => finish(true), []);
  const cloud = useCloudAccount();
  const busy = step !== 'input' || sending || closing;
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  async function close() {
    if (closing || (busy && !done)) return;
    leave(true);
    input.current?.blur();
    await pause(310);
    dismiss();
  }
  async function change(text: string) {
    if (busy) return;
    const digits = text.replace(/\D/g, '').slice(0, 6);
    fill(digits);
    warn('');
    if (digits.length !== 6) return;
    input.current?.blur();
    setStep('waiting');
    const result = await Promise.all([
      (action
        ? action.execute(digits).then(() => undefined)
        : cloud.changePasswordVerify(digits)
      ).then(
        (value) => ({ value }),
        (error) => ({ error }),
      ),
      pause(650),
    ]);
    if (!dialog.current?.open) return;
    const checked = result[0];
    if ('error' in checked) {
      setStep('failure');
      warn(message(checked.error));
      await pause(850);
      fill('');
      setStep('input');
    } else {
      if (checked.value) accept(checked.value);
      setStep('verified');
    }
  }
  return (
    <dialog
      ref={dialog}
      className="pwd-confirm"
      aria-label="验证邮箱"
      data-step={step}
      data-closing={closing || undefined}
      onCancel={(e) => {
        e.stopPropagation();
        e.preventDefault();
        void close();
      }}
    >
      <h2>
        {step === 'verified' ? (action?.success ?? '验证通过') : (action?.title ?? '输入验证码')}
      </h2>
      <p>
        {step === 'verified'
          ? action
            ? '操作已完成。'
            : '身份已确认，继续设置新密码。'
          : '验证码已发送至 ' + email}
      </p>
      {action && step !== 'verified' && <p>输入第六位后立即执行，无法撤销。</p>}
      <div className="pwd-code">
        <div className="pwd-slots" aria-hidden="true">
          {Array.from({ length: 6 }, (_, i) => (
            <span key={i} data-caret={i === code.length || undefined}>
              <b key={code[i]}>{code[i]}</b>
            </span>
          ))}
        </div>
        <input
          ref={input}
          aria-label="邮箱验证码"
          type="text"
          autoComplete="one-time-code"
          inputMode="numeric"
          pattern="[0-9]*"
          value={code}
          disabled={busy}
          onChange={(e) => void change(e.target.value)}
        />
        <div className="pwd-circle">
          {step === 'waiting' && (
            <span role="status" aria-label="正在验证" className="auth-spinner" />
          )}
          {step === 'verified' && <OneStrokeCheck onDrawn={drawn} />}
          {step === 'failure' && (
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
            >
              <circle cx="12" cy="12" r="10" />
              <path pathLength="1" d="M8 8l8 8m0-8l-8 8" />
            </svg>
          )}
        </div>
      </div>
      {(problem || error) && <p role="alert">{problem || error}</p>}
      <div className="pwd-actions">
        {step === 'verified' ? (
          done && (
            <button className="workbench-detail-button" onClick={close}>
              {action ? '完成' : '继续'}
            </button>
          )
        ) : (
          <>
            <button disabled={busy} onClick={close}>
              取消
            </button>
            <button
              disabled={busy || cooldown > 0}
              onClick={() => {
                warn('');
                fill('');
                resend();
              }}
            >
              {sending
                ? '正在发送…'
                : cooldown
                  ? '重新发送（' + cooldown + 's）'
                  : '重新发送验证码'}
            </button>
          </>
        )}
      </div>
    </dialog>
  );
}
