import React from 'react';

export interface ToggleSwitchProps {
  checked: boolean;
  onChange: (nextChecked: boolean) => void;
  disabled?: boolean;
  label?: string;
  size?: 'sm' | 'md';
  showText?: boolean;
  testId?: string;
  className?: string;
}

/**
 * Accessible sliding ON/OFF switch for PHANTOM settings:
 * - Green track + thumb positioned RIGHT = ON
 * - Red track + thumb positioned LEFT = OFF
 * - Clear text label prevents ambiguity on any screen.
 */
export const ToggleSwitch: React.FC<ToggleSwitchProps> = ({
  checked,
  onChange,
  disabled = false,
  label,
  size = 'md',
  showText = true,
  testId,
  className = '',
}) => {
  const trackClasses =
    size === 'sm' ? 'w-10 h-5' : 'w-12 h-6';
  const thumbClasses =
    size === 'sm'
      ? checked
        ? 'w-3.5 h-3.5 translate-x-5.5'
        : 'w-3.5 h-3.5 translate-x-0.5'
      : checked
      ? 'w-4.5 h-4.5 translate-x-6.5'
      : 'w-4.5 h-4.5 translate-x-0.5';

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label ? `${label} ${checked ? 'ON' : 'OFF'}` : checked ? 'ON' : 'OFF'}
      data-testid={testId}
      data-state={checked ? 'on' : 'off'}
      disabled={disabled}
      onClick={() => {
        if (!disabled) onChange(!checked);
      }}
      className={`inline-flex items-center gap-2 shrink-0 select-none cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-[#8B5CF6]/70 rounded-full ${className}`}
    >
      {showText && (
        <span
          className={`text-[11px] font-mono font-bold tracking-wide min-w-[24px] text-right transition-colors ${
            checked ? 'text-emerald-400' : 'text-rose-400'
          }`}
        >
          {checked ? 'ON' : 'OFF'}
        </span>
      )}
      <span
        aria-hidden="true"
        className={`relative inline-flex items-center rounded-full border transition-colors duration-200 ease-out ${trackClasses} ${
          checked
            ? 'bg-emerald-500 border-emerald-400'
            : 'bg-rose-600/90 border-rose-400/80'
        }`}
      >
        <span
          className={`inline-block rounded-full bg-white shadow-sm transform transition-transform duration-200 ease-out ${thumbClasses}`}
        />
      </span>
    </button>
  );
};
