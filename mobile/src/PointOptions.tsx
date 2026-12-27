import { FogSelect } from './EditorControls';

export function PointOption({
  kind,
  value,
  onChange,
}: {
  kind: 'alerts' | 'reminder';
  value: string;
  onChange: (value: string) => void;
}) {
  const lead = kind === 'alerts';
  const choices = lead
    ? ['0', '5', '10', '15', '30', '60', '1440']
    : ['once', '5', '10', '15', '30', '60'];
  return (
    <FogSelect
      aria-label={lead ? '提前提醒' : '持续提醒'}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      {(!choices.includes(value) ? [...choices, value] : choices).map((n) => (
        <option key={n} value={n}>
          {lead
            ? n === '0'
              ? '仅准时'
              : n === '1440'
                ? '提前一天'
                : n + ' 分钟前'
            : n === 'once'
              ? '关闭'
              : '每 ' + n + ' 分钟'}
        </option>
      ))}
    </FogSelect>
  );
}
export const pointHelp = '到点提醒，不占用时长。默认最多追加 3 次，夜间暂停追加。';
