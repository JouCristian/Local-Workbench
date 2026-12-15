import { afterEach, expect, test, vi } from 'vitest';
import { prepareAttachments, stageAttachment } from '../mobile/src/assistant-attachments';
const settings = { key: 'fixture', model: 'deepseek-flash' } as const;
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
test('a stalled document upload times out and cancels the pending request', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('window', globalThis);
  let request: AbortSignal | undefined;
  vi.stubGlobal('fetch', (_url: string, init: RequestInit) => {
    request = init.signal!;
    return new Promise(() => {});
  });
  const file = stageAttachment(new File(['test'], 'plan.pdf'), 'file');
  const result = prepareAttachments([file], settings, new AbortController().signal);
  const checked = expect(result).rejects.toMatchObject({ code: 'timeout' });
  await vi.advanceTimersByTimeAsync(35001);
  await checked;
  expect(request?.aborted).toBe(true);
});
test('text stays local until the model request and reports its stage', async () => {
  vi.stubGlobal('window', globalThis);
  const upload = vi.fn();
  vi.stubGlobal('fetch', upload);
  const stage = vi.fn();
  const parts = await prepareAttachments(
    [stageAttachment(new File(['agenda'], 'plan.txt'), 'file')],
    settings,
    new AbortController().signal,
    stage,
  );
  expect(upload).not.toHaveBeenCalled();
  expect(stage).toHaveBeenCalledWith('正在读取文本 · 1/1');
  expect(parts[0]).toMatchObject({ type: 'text', text: expect.stringContaining('agenda') });
});

test('spreadsheets and PDF use the correct purpose and keep their selection order', async () => {
  vi.stubGlobal('window', globalThis);
  const types: string[] = [];
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    const form = init.body as FormData;
    const purpose = String(form.get('purpose'));
    types.push(purpose);
    if (purpose === 'user_data') await new Promise((resolve) => setTimeout(resolve, 15));
    return Response.json({ id: 'file-api-' + purpose });
  });
  const parts = await prepareAttachments(
    ['budget.xlsx', 'notes.pdf'].map((name) =>
      stageAttachment(new File(['fixture'], name), 'file'),
    ),
    settings,
    new AbortController().signal,
  );
  expect(types).toEqual(['user_data', 'text_recognition']);
  expect(parts).toEqual([
    { type: 'file', file_id: 'file-api-user_data' },
    { type: 'file', file_id: 'file-api-text_recognition' },
  ]);
});
