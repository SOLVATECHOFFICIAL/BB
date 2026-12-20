import React, { useEffect, useRef, useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import {
  isInstallPromptCoolingDown,
  markInstallPromptDismissed,
  usePWAInstall,
} from '../utils/pwa';

interface InstallPromptBannerProps {
  /** Force open from Settings → Install App button if desired */
  forceVisible?: boolean;
  onForceClose?: () => void;
}

export const InstallPromptBanner: React.FC<InstallPromptBannerProps> = ({
  forceVisible = false,
  onForceClose,
}) => {
  const { isInstalled, isIOS, isAndroid, canInstallPrompt, install } = usePWAInstall();
  const [visible, setVisible] = useState(false);
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const [dragX, setDragX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const startXRef = useRef<number | null>(null);

  useEffect(() => {
    if (isInstalled) {
      setVisible(false);
      return;
    }
    if (forceVisible) {
      setVisible(true);
      setShowIOSGuide(isIOS && !canInstallPrompt);
      return;
    }
    if (isInstallPromptCoolingDown()) return;
    // Show gently after a short delay on Android, iOS Safari, or whenever installable
    if (!canInstallPrompt && !isIOS && !isAndroid) return;
    const timer = window.setTimeout(() => {
      if (!isInstallPromptCoolingDown()) {
        setVisible(true);
      }
    }, 2800);
    return () => window.clearTimeout(timer);
  }, [isInstalled, isIOS, isAndroid, canInstallPrompt, forceVisible]);

  if (isInstalled || !visible) return null;

  const dismiss = () => {
    markInstallPromptDismissed();
    setVisible(false);
    setDragX(0);
    setDragging(false);
    setShowIOSGuide(false);
    onForceClose?.();
  };

  const handleInstall = async () => {
    if (canInstallPrompt) {
      const outcome = await install();
      if (outcome === 'accepted') {
        setVisible(false);
        onForceClose?.();
      } else if (outcome === 'dismissed') {
        dismiss();
      }
      return;
    }
    setShowIOSGuide(true);
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    startXRef.current = e.clientX;
    setDragging(true);
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (startXRef.current === null) return;
    const dx = e.clientX - startXRef.current;
    setDragX(dx);
  };

  const onPointerUp = () => {
    if (startXRef.current === null) return;
    if (Math.abs(dragX) > 90) {
      dismiss();
    } else {
      setDragX(0);
      setDragging(false);
    }
    startXRef.current = null;
  };

  const opacity = Math.max(0.2, 1 - Math.abs(dragX) / 220);

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed left-3 right-3 bottom-20 lg:left-auto lg:right-5 lg:bottom-5 lg:w-[360px] z-40 touch-pan-y select-none"
      style={{
        transform: `translateX(${dragX}px)`,
        opacity,
        transition: dragging ? 'none' : 'transform 220ms ease-out, opacity 220ms ease-out',
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <div className="rounded-xl border border-[#2d3d35] bg-[#0e1513]/95 backdrop-blur-md shadow-[0_14px_40px_-10px_rgba(0,0,0,0.8)] p-3.5">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-lg bg-[#00a884]/15 border border-[#00a884]/30 flex items-center justify-center shrink-0 text-[#25d366]">
            <Download className="w-4 h-4" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-start justify-between gap-2">
              <p className="text-[13px] font-semibold text-[#e9edef] leading-tight">
                Install PHANTOM App
              </p>
              <button
                type="button"
                onClick={dismiss}
                aria-label="Dismiss install prompt"
                className="text-[#667781] hover:text-[#e9edef] p-0.5 -mt-0.5 -mr-0.5 rounded transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[12px] text-[#8696a0] mt-0.5 leading-snug">
              {showIOSGuide
                ? isIOS
                  ? 'Tap Share in Safari, then Add to Home Screen for full app mode and alerts.'
                  : 'Open your browser menu and tap Install app or Add to Home Screen.'
                : 'Quick home-screen launch and real-time alerts. Swipe to dismiss.'}
            </p>
            <div className="mt-2.5 flex items-center gap-2">
              {!showIOSGuide ? (
                <button
                  type="button"
                  onClick={handleInstall}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#00a884] hover:bg-[#029475] text-[#0b141a] text-[12px] font-semibold px-3 py-1.5 transition cursor-pointer"
                >
                  {isIOS && !canInstallPrompt ? (
                    <>
                      <Share className="w-3.5 h-3.5" />
                      How to install
                    </>
                  ) : (
                    <>
                      <Download className="w-3.5 h-3.5" />
                      Install App
                    </>
                  )}
                </button>
              ) : null}
              <button
                type="button"
                onClick={dismiss}
                className="text-[12px] font-medium text-[#8696a0] hover:text-[#e9edef] px-2.5 py-1.5 rounded-lg transition cursor-pointer"
              >
                Later
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
