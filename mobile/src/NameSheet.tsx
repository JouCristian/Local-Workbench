import { useState } from 'react';
import { MobileSheet } from './MobileSheet';
import { useMemoryFocus } from './use-memory-viewport';
import { SaveFeedbackContent, useSaveFeedback } from './SaveFeedback';

export function NameSheet({
  account = false,
  label = '重命名对话',
  value,
  save,
  dismiss,
}: {
  label?: string;
  account?: boolean;
  value: string;
  save: (text: string) => Promise<void>;
  dismiss: () => void;
}) {
  const feedback = useSaveFeedback(),
    [error, warn] = useState('');
  const locked = !!feedback.phase;
  return (
    <MobileSheet
      kind="form"
      title={account ? '修改账户名称' : label}
      dismissDisabled={locked}
      onDismiss={dismiss}
    >
      {(close) => (
        <form
          className="me-cloud-form name-sheet"
          onSubmit={(e) => {
            e.preventDefault();
            const field = e.currentTarget.elements.namedItem('name') as HTMLInputElement;
            if (locked) return;
            const name = field.value.trim();
            if (!name) return warn('请输入名称');
            field.blur();
            warn('');
            void feedback
              .run(() => save(name))
              .catch((e) => warn(e instanceof Error ? e.message : '未能保存，请重试'));
          }}
        >
          <NameField value={value} label={label} account={account} locked={locked} />
          {account && <p className="me-sheet-text">3–32 位英文字母、数字、连字符或下划线</p>}
          {error && <p role="alert">{error}</p>}
          <button
            className="workbench-detail-button me-avatar-action"
            disabled={locked}
            data-feedback={feedback.phase ?? undefined}
          >
            <SaveFeedbackContent feedback={feedback} onFinished={() => close()}>
              {account ? '保存账户名称' : '确认修改'}
            </SaveFeedbackContent>
          </button>
        </form>
      )}
    </MobileSheet>
  );
}
function NameField({
  value,
  account,
  label,
  locked,
}: {
  label: string;
  value: string;
  account: boolean;
  locked: boolean;
}) {
  const ref = useMemoryFocus<HTMLInputElement>();
  return (
    <label>
      {account ? '账户名称' : label === '重命名对话' ? '对话名称' : label}
      <input
        ref={ref}
        name="name"
        defaultValue={value}
        disabled={locked}
        autoComplete="off"
        autoCapitalize="none"
        maxLength={account ? 32 : 80}
        required
      />
    </label>
  );
}
