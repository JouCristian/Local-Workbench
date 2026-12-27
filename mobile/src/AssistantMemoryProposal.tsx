import { useState } from 'react';
import { Brain, ChevronRight } from 'lucide-react';
import type { MemoryProposal } from './assistant-conversations';
import { MobileSheet } from './MobileSheet';
import { FogSwap } from './FogSwap';
import { SaveFeedbackContent, useSaveFeedback } from './SaveFeedback';

const statusLabels: Record<MemoryProposal['status'], string> = {
  pending: '待确认',
  accepted: '已记住',
  dismissed: '已拒绝',
};

export function AssistantMemoryCard({
  proposal,
  onOpen,
}: {
  proposal: MemoryProposal;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      className="assistant-operation-card assistant-memory-card"
      data-status={proposal.status}
      onClick={onOpen}
    >
      <Brain aria-hidden="true" />
      <span>
        <strong>记忆提议 · {proposal.category}</strong>
        <span className="ai-memory-card-preview">{proposal.text}</span>
        <small>
          <FogSwap view={proposal.status} inline compact>
            {statusLabels[proposal.status]}
          </FogSwap>
        </small>
      </span>
      <ChevronRight aria-hidden="true" />
    </button>
  );
}

export function AssistantMemoryDetails({
  proposal,
  onClose,
  onAccept,
  onReject,
}: {
  proposal: MemoryProposal;
  onClose: () => void;
  onAccept: () => Promise<void> | void;
  onReject: () => Promise<void> | void;
}) {
  const [warning,report]=useState('')
  const [busy, setBusy] = useState(false);
  const acceptFeedback = useSaveFeedback(true);
  const rejectFeedback = useSaveFeedback(true);
  const locked = busy || Boolean(acceptFeedback.phase) || Boolean(rejectFeedback.phase);

  const isPending = proposal.status === 'pending';
  const layout =
    rejectFeedback.phase || proposal.status === 'dismissed'
      ? 'cancel'
      : acceptFeedback.phase || proposal.status === 'accepted'
        ? 'save'
        : 'rest';

  async function runAction(fn: () => Promise<void> | void) {
    if (locked || !isPending) return;
    setBusy(true);
    try {
      await fn();
    } catch(e){report(e instanceof Error?e.message:"记忆未保存") } finally {
      setBusy(false);
    }
  }

  return (
    <MobileSheet
      title="长期记忆提议"
      subtitle={statusLabels[proposal.status]}
      kind="assistant-operation"
      swipeToClose
      dismissDisabled={locked}
      onDismiss={onClose}
    >
      <ul className="assistant-operation-items">
        <li>
          <strong>AI 提议记住以下偏好</strong>
          <dl>
            <div>
              <dt>记忆分类</dt>
              <dd>{proposal.category}</dd>
            </div>
            <div>
              <dt>具体内容</dt>
              <dd>{proposal.text}</dd>
            </div>
            <div>
              <dt>用途说明</dt>
              <dd>确认后将保存到「长期记忆」，登录后随账户同步。可随时在右上角管理或删除。</dd>
            </div>
          </dl>
        </li>
      </ul>

      {warning&&<p role="alert">{warning}</p>}
      <div className="assistant-operation-controls">
        <div
          className="assistant-operation-action-row"
          data-layout={layout}
          data-has-save={isPending || proposal.status === 'accepted' || Boolean(acceptFeedback.phase)}
          data-has-edit={false}
        >
          <div
            className="assistant-operation-slot"
            inert={layout === 'cancel' || (!isPending && proposal.status !== 'accepted' && !acceptFeedback.phase)}
          >
            <button
              type="button"
              className="me-avatar-action"
              data-fog-feedback=""
              data-feedback={acceptFeedback.phase ?? undefined}
              disabled={locked || !isPending}
              onClick={() =>
                void runAction(() =>
                  acceptFeedback.run(async () => {
                    await onAccept();
                  }),
                )
              }
            >
              <SaveFeedbackContent feedback={acceptFeedback} fog progressLabel="正在保存…">
                {proposal.status === 'accepted' ? '已记住' : '接受并记住'}
              </SaveFeedbackContent>
            </button>
          </div>
          <div className="assistant-operation-slot" inert />
          <div
            className="assistant-operation-slot"
            inert={layout === 'save' || (!isPending && proposal.status !== 'dismissed' && !rejectFeedback.phase)}
          >
            <button
              type="button"
              className="me-avatar-action"
              data-fog-feedback=""
              data-cancel-action=""
              data-feedback={rejectFeedback.phase ?? undefined}
              disabled={locked || !isPending}
              onClick={() =>
                void runAction(() =>
                  rejectFeedback.run(async () => {
                    await onReject();
                  }),
                )
              }
            >
              <SaveFeedbackContent feedback={rejectFeedback} fog progressLabel="正在拒绝…">
                {proposal.status === 'dismissed' ? '已拒绝' : '拒绝'}
              </SaveFeedbackContent>
            </button>
          </div>
        </div>
      </div>
    </MobileSheet>
  );
}
