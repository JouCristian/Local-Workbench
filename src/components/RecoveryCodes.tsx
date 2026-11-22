import { useState } from 'react';

export function RecoveryCodes({ codes, done }: { codes: string[]; done: () => void }) {
  const [copy, setCopy] = useState('');
  return (
    <div className="recovery-codes">
      <p>请将恢复码保存在安全位置。页面只显示这批恢复码一次，重设密码后整批更新。</p>
      <ul>
        {codes.map((code) => (
          <li key={code}>
            <code>{code}</code>
          </li>
        ))}
      </ul>
      <div className="button-group">
        <button
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(codes.join('\n'));
              setCopy('恢复码已复制');
            } catch {
              setCopy('无法访问剪贴板，请手动复制');
            }
          }}
        >
          复制恢复码
        </button>
        <button type="button" className="primary" onClick={done}>
          我已保存恢复码
        </button>
      </div>
      {copy && <p role="status">{copy}</p>}
    </div>
  );
}
