export function IosSwitch({
  checked,
  label,
  onChange,
}: {
  checked: boolean;
  label: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className="me-switch"
      onClick={() => onChange(!checked)}
    >
      <span className="me-switch-thumb" aria-hidden="true" />
    </button>
  );
}
