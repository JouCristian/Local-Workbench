import { parseSnapshot } from '../../../src/domain/model';
import type { AssistantInsert } from '../../../src/domain/assistant';
import type { AgentAction } from '../../../src/domain/agent';
import * as accounts from './accounts';
import * as assistant from './assistant';
import { download, readFile } from './files';
import { apply, operation, revise, transition } from './operations';
import { workspace, type Workspace } from './storage';
import {
  batchTasks,
  finishSchedule,
  readTable,
  removeRecord,
  savePlans,
  saveRecord,
  snapshot,
  workspaceRead,
  workspaceWrite,
} from './workspace';
import { cancelSpeech, startSpeech, stopSpeech } from './voice';

export class Channel<T> {
  onmessage: (event: T) => void = () => {};
}
export function isTauri() {
  return false;
}

export async function invoke<T>(command: string, args: Record<string, unknown> = {}): Promise<T> {
  return (await dispatch(command, args)) as T;
}

async function dispatch(command: string, args: Record<string, unknown>) {
  const arg = (name: string) => String(args[name] ?? '');
  switch (command) {
    case 'auth_bootstrap':
      return accounts.bootstrap();
    case 'auth_login':
      return accounts.login(arg('username'), arg('password'), args.remember === true);
    case 'auth_register':
      return accounts.register(arg('username'), arg('password'));
    case 'auth_recover':
      return accounts.recover(arg('username'), arg('code'), arg('password'));
  }
  const session = await accounts.activeSession(args.session);
  const { uid, token } = session;
  const read = <T>(fn: (ws: Workspace) => T) => workspace(uid, fn);
  const write = <T>(fn: (ws: Workspace) => T) => workspace(uid, fn, true);
  const events =
    <T>(handler: Channel<T>) =>
    (event: T) =>
      handler.onmessage(event);
  switch (command) {
    case 'auth_logout':
      assistant.cancelChat(token);
      assistant.deleteKey(token);
      cancelSpeech(token);
      return accounts.logout(session);
    case 'auth_update_profile':
      return accounts.updateProfile(
        uid,
        (args.name ?? null) as string | null,
        (args.displayName ?? null) as string | null,
      );
    case 'auth_avatar':
      return accounts.avatar(uid, (args.data ?? null) as string | null);
    case 'auth_change_password':
      return accounts.changePassword(session, arg('oldPassword'), arg('newPassword'));
    case 'auth_rotate_codes':
      return accounts.rotateCodes(uid, arg('password'));
    case 'workspace_read':
      return read((ws) => workspaceRead(ws, arg('operation'), (args.values ?? []) as unknown[]));
    case 'workspace_write':
      return write((ws) => workspaceWrite(ws, arg('operation'), (args.values ?? []) as unknown[]));
    case 'workspace_save':
      return write((ws) => {
        saveRecord(ws.data, readTable(args.table), args.record);
        snapshot(ws.data);
      });
    case 'workspace_delete':
      return write((ws) => removeRecord(ws.data, readTable(args.table), arg('id')));
    case 'set_schedule_completion':
      return write((ws) => finishSchedule(ws.data, args));
    case 'save_task_schedules':
      return write((ws) => savePlans(ws.data, args));
    case 'batch_tasks':
      return write((ws) => batchTasks(ws.data, args.ids as string[], arg('action')));
    case 'data_directory':
      return '当前浏览器的 IndexedDB';
    case 'workspace_read_backup': {
      const file = readFile(arg('path'));
      if (file.size > 30 * 1024 * 1024) throw new Error('文件超过 30 MB');
      return file.text();
    }
    case 'workspace_write_backup':
      return download(arg('path'), JSON.stringify(await read((ws) => snapshot(ws.data)), null, 2));
    case 'restore_snapshot': {
      const incoming = parseSnapshot(JSON.stringify(args.snapshot));
      const { format: _format, version: _version, exported_at: _exported, ...data } = incoming;
      const previous = await write((ws) => {
        const previous = snapshot(ws.data);
        ws.backups = [...ws.backups.slice(-1), previous];
        ws.data = data;
        return previous;
      });
      const name = `local-workbench-before-restore-${previous.exported_at.replaceAll(':', '-')}.json`;
      download(name, JSON.stringify(previous, null, 2));
      return name;
    }
    case 'assistant_key_status':
      return assistant.hasKey(token);
    case 'assistant_save_key':
      return assistant.saveKey(token, arg('key'));
    case 'assistant_delete_key':
      return assistant.deleteKey(token);
    case 'assistant_test_connection':
      return assistant.testConnection(token);
    case 'assistant_cancel':
      return assistant.cancelChat(token, arg('id'));
    case 'assistant_chat':
      return assistant.chat(
        token,
        args.request as Parameters<typeof assistant.chat>[1],
        events(args.events as Channel<Parameters<Parameters<typeof assistant.chat>[2]>[0]>),
      );
    case 'assistant_attachment':
      return assistant.fileAttachment(arg('path'));
    case 'assistant_attachment_bytes':
      return assistant.attachment(arg('name'), arg('data'));
    case 'assistant_clipboard_files':
      return [];
    case 'assistant_activity':
    case 'assistant_operations':
    case 'assistant_presentations':
    case 'assistant_trace':
      return read((ws) => {
        const conversation = arg('conversationId');
        const ops = ws.operations.filter((item) => item.conversation_id === conversation);
        const views = ws.presentations.filter((item) =>
          ops.some((op) => op.id === item.operation_id),
        );
        const trace = ws.steps.filter((item) => item.conversationId === conversation);
        return command === 'assistant_operations'
          ? ops
          : command === 'assistant_presentations'
            ? views
            : command === 'assistant_trace'
              ? trace
              : { ops, views, trace };
      });
    case 'assistant_operation_edit':
    case 'assistant_operation_transition':
    case 'assistant_operation_apply':
      return write((ws) => {
        const op = operation(ws, arg('conversationId'), arg('id'), Number(args.revision));
        if (command === 'assistant_operation_edit')
          return revise(ws, op, arg('title'), args.actions as AgentAction[]);
        if (command === 'assistant_operation_transition') return transition(ws, op, arg('state'));
        return apply(ws, op);
      });
    case 'assistant_apply':
      return write((ws) => {
        const msg = ws.messages.find((item) => item.id === args.messageId);
        if (
          !msg ||
          msg.draft_state !== 'pending' ||
          (args.expectedRevision != null && (msg.draft_revision ?? 0) !== args.expectedRevision)
        )
          throw new Error('草稿已变化或已结束');
        const inserts = args.inserts as AssistantInsert[];
        for (const item of inserts) saveRecord(ws.data, item.table, item.record);
        snapshot(ws.data);
        msg.draft_state = 'applied';
        msg.draft_revision = (msg.draft_revision ?? 0) + 1;
        return inserts.length;
      });
    case 'assistant_voice_start':
      return startSpeech(
        token,
        arg('id'),
        events(args.events as Channel<Parameters<Parameters<typeof startSpeech>[2]>[0]>),
      );
    case 'assistant_voice_finish':
      return stopSpeech(token, arg('id'));
    case 'assistant_voice_cancel':
      return cancelSpeech(token, arg('id'));
    default:
      throw new Error('此操作在移动端不可用');
  }
}
