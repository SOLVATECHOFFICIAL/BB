import { useState } from 'react';
import { Shield } from 'lucide-react';

export const PHANTOM_LOGO_SRC = '/src/assets/images/phantom_logo_1797759963306.jpg';

interface PhantomLogoProps {
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

export function PhantomLogo({ size = 'md', className = '' }: PhantomLogoProps) {
  const [failed, setFailed] = useState(false);

  const dims =
    size === 'sm'
      ? 'w-8 h-8 rounded-lg'
      : size === 'lg'
      ? 'w-12 h-12 rounded-xl'
      : 'w-9 h-9 rounded-xl';

  if (failed) {
    return (
      <div
        aria-label="PHANTOM"
        className={`${dims} shrink-0 flex items-center justify-center bg-gradient-to-br from-emerald-500/25 via-[#0B1410] to-[#05070A] border border-emerald-500/35 text-emerald-400 shadow-[0_0_20px_rgba(16,185,129,0.18)] ${className}`}
      >
        <Shield className={size === 'sm' ? 'w-4 h-4' : size === 'lg' ? 'w-6 h-6' : 'w-4.5 h-4.5'} aria-hidden="true" />
      </div>
    );
  }

  return (
    <img
      src={PHANTOM_LOGO_SRC}
      alt="PHANTOM logo"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`${dims} shrink-0 object-cover border border-emerald-500/35 bg-[#05070A] shadow-[0_0_18px_rgba(16,185,129,0.18)] ${className}`}
    />
  );
}
