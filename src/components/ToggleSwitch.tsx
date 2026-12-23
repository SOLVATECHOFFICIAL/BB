import React, { useEffect, useRef, useState } from 'react';
import { createDebouncedToggleScheduler } from '../utils/optimisticToggle';

export interface ToggleSwitchProps {
  checked: boolean;
  onChange: (nextChecked: boolean) => void;
  disabled?: boolean;
  label?: string;
  size?: 'sm' | 'md';
  showText?: boolean;
  testId?: string;
  className?: string;
  /** Milliseconds to wait after the last rapid tap before committing onChange (0 = immediate). */
  debounceMs?: number;
}

/**
 * Accessible sliding ON/OFF switch for PHANTOM settings:
 * - Flips instantaneously in local UI on every tap (zero lag / zero flicker).
 * - Rapid tapping (e.g. 20 clicks) settles to the final value and syncs once.
 * - Green track + thumb positioned RIGHT = ON
 * - Red track + thumb positioned LEFT = OFF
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
  debounceMs = 420,
}) => {
  const [optimisticChecked, setOptimisticChecked] = useState(checked);
  const schedulerRef = useRef(createDebouncedToggleScheduler(debounceMs));
  const lastDebounceRef = useRef(debounceMs);
  const lastCommittedRef = useRef<boolean | null>(null);
  const checkedRef = useRef(checked);
  checkedRef.current = checked;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    if (lastDebounceRef.current !== debounceMs) {
      schedulerRef.current.flush();
      schedulerRef.current = createDebouncedToggleScheduler(debounceMs);
      lastDebounceRef.current = debounceMs;
    }
  }, [debounceMs]);

  // Keep UI synced with server/parent changes when no rapid local tap is pending
  useEffect(() => {
    if (!schedulerRef.current.hasPending()) {
      if (lastCommittedRef.current !== null && lastCommittedRef.current !== checked) {
        // Parent rolled back or updated externally — honor it
        setOptimisticChecked(checked);
        lastCommittedRef.current = null;
      } else if (lastCommittedRef.current === null) {
        setOptimisticChecked(checked);
      }
    }
  }, [checked]);

  // Flush any pending final toggle value if the component unmounts mid-debounce
  useEffect(() => {
    const scheduler = schedulerRef.current;
    return () => {
      scheduler.flush();
    };
  }, []);

  const displayChecked = optimisticChecked;

  const trackClasses =
    size === 'sm' ? 'w-10 h-5' : 'w-12 h-6';
  const thumbClasses =
    size === 'sm'
      ? displayChecked
        ? 'w-3.5 h-3.5 translate-x-5.5'
        : 'w-3.5 h-3.5 translate-x-0.5'
      : displayChecked
      ? 'w-4.5 h-4.5 translate-x-6.5'
      : 'w-4.5 h-4.5 translate-x-0.5';

  const handleToggle = () => {
    if (disabled) return;
    const nextValue = !optimisticChecked;
    setOptimisticChecked(nextValue);
    if (debounceMs <= 0) {
      lastCommittedRef.current = null;
      onChangeRef.current(nextValue);
      return;
    }
    schedulerRef.current.schedule(nextValue, (finalValue) => {
      lastCommittedRef.current = finalValue;
      // Clear local lock shortly after commit so server rollback/sync can always update UI
      window.setTimeout(() => {
        lastCommittedRef.current = null;
      }, 2_500);
      if (finalValue !== checkedRef.current) {
        onChangeRef.current(finalValue);
      } else {
        // User toggled back to original value before settling — zero wasted backend call!
        lastCommittedRef.current = null;
      }
    });
  };

  return (
    <button
      type="button"
      role="switch"
      aria-checked={displayChecked}
      aria-label={label ? `${label} ${displayChecked ? 'ON' : 'OFF'}` : displayChecked ? 'ON' : 'OFF'}
      data-testid={testId}
      data-state={displayChecked ? 'on' : 'off'}
      disabled={disabled}
      onClick={handleToggle}
      className={`inline-flex items-center gap-2 shrink-0 select-none cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-[#8B5CF6]/70 rounded-full ${className}`}
    >
      {showText && (
        <span
          className={`text-[11px] font-mono font-bold tracking-wide min-w-[24px] text-right transition-colors ${
            displayChecked ? 'text-emerald-400' : 'text-rose-400'
          }`}
        >
          {displayChecked ? 'ON' : 'OFF'}
        </span>
      )}
      <span
        aria-hidden="true"
        className={`relative inline-flex items-center rounded-full border transition-colors duration-200 ease-out ${trackClasses} ${
          displayChecked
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
