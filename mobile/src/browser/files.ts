const opened = new Map<string, File>();

type Options = {
  multiple?: boolean;
  directory?: boolean;
  title?: string;
  defaultPath?: string;
  filters?: { name: string; extensions: string[] }[];
};

export function open(options: Options & { multiple: true }): Promise<string[] | null>;
export function open(options?: Options & { multiple?: false }): Promise<string | null>;
export function open(options: Options = {}): Promise<string | string[] | null> {
  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = options.multiple ?? false;
  input.accept =
    options.filters?.flatMap((filter) => filter.extensions.map((ext) => `.${ext}`)).join(',') ?? '';
  input.hidden = true;
  document.body.append(input);
  return new Promise((resolve) => {
    const done = (value: string | string[] | null) => {
      input.remove();
      resolve(value);
    };
    input.addEventListener('cancel', () => done(null), { once: true });
    input.addEventListener(
      'change',
      () => {
        const keys = Array.from(input.files ?? [], (file) => {
          const key = crypto.randomUUID();
          opened.set(key, file);
          return key;
        });
        done(input.multiple ? keys : (keys[0] ?? null));
      },
      { once: true },
    );
    input.click();
  });
}

export async function save(options: Options = {}) {
  return options.defaultPath ?? 'local-workbench.json';
}

export function readFile(path: string) {
  const file = opened.get(path);
  if (!file) throw new Error('请重新选择文件');
  opened.delete(path);
  return file;
}

export function download(name: string, contents: string) {
  const url = URL.createObjectURL(new Blob([contents], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
