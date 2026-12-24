import React, { useEffect, useRef, useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import {
  isInstallPromptCoolingDown,
  markInstallPromptDismissed,
  usePWAInstall,
} from '../utils/pwa';
import { VideoGuideChip } from './VideoGuideChip';

interface InstallPromptBannerProps {
  /** Force open from Settings → Install PHANTOM button */
  forceVisible?: boolean;
  onForceClose?: () => void;
}

export const InstallPromptBanner: React.FC<InstallPromptBannerProps> = ({
  forceVisible = false,
  onForceClose,
}) => {
  const { isInstalled, isIOS, isAndroid, canInstallPrompt, install } = usePWAInstall();
  const [visible, setVisible] = useState(false);
  const [showManualGuide, setShowManualGuide] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [dragX, setDragX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const startXRef = useRef<number | null>(null);

  useEffect(() => {
    if (isInstalled) {
      setVisible(false);
      return;
    }
    if (forceVisible) {
      setFeedback(null);
      setVisible(true);
      setShowManualGuide(!canInstallPrompt);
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
    setShowManualGuide(false);
    setFeedback(null);
    onForceClose?.();
  };

  const handleInstall = async () => {
    setFeedback(null);
    if (canInstallPrompt) {
      const outcome = await install();
      if (outcome === 'accepted') {
        setFeedback('Prompt accepted — waiting for your browser to confirm installation.');
      } else if (outcome === 'dismissed') {
        dismiss();
      } else {
        setShowManualGuide(true);
      }
      return;
    }
    setShowManualGuide(true);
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
      <div className="rounded-xl border border-[#8B5CF6]/40 bg-[#11111A]/95 backdrop-blur-md shadow-[0_14px_40px_-10px_rgba(0,0,0,0.85)] p-3.5">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-lg bg-[#8B5CF6]/20 border border-[#8B5CF6]/40 flex items-center justify-center shrink-0 text-[#A78BFA]">
            {isIOS && !canInstallPrompt ? (
              <Share className="w-4 h-4" />
            ) : (
              <Download className="w-4 h-4" />
            )}
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 flex-wrap">
                <p className="text-[13px] font-semibold text-zinc-100 leading-tight">
                  Install PHANTOM
                </p>
                <VideoGuideChip placement="install" className="!py-0.5 !px-2 !text-[10px]" />
              </div>
              <button
                type="button"
                onClick={dismiss}
                aria-label="Dismiss install prompt"
                className="text-zinc-500 hover:text-zinc-100 p-0.5 -mt-0.5 -mr-0.5 rounded transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[12px] text-zinc-400 mt-0.5 leading-snug">
              {feedback
                ? feedback
                : showManualGuide
                ? isIOS
                  ? 'Tap Share in Safari, then choose Add to Home Screen for standalone app mode and push alerts.'
                  : 'Open your browser menu and choose Install PHANTOM or Add to Home Screen.'
                : 'Quick home-screen launch and real-time push alerts. Swipe to dismiss.'}
            </p>
            <div className="mt-2.5 flex items-center gap-2">
              {!showManualGuide ? (
                <button
                  type="button"
                  onClick={() => void handleInstall()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-[12px] font-semibold px-3 py-1.5 transition cursor-pointer"
                >
                  {isIOS && !canInstallPrompt ? (
                    <>
                      <Share className="w-3.5 h-3.5" />
                      How to install
                    </>
                  ) : (
                    <>
                      <Download className="w-3.5 h-3.5" />
                      Install PHANTOM
                    </>
                  )}
                </button>
              ) : null}
              <button
                type="button"
                onClick={dismiss}
                className="text-[12px] font-medium text-zinc-400 hover:text-zinc-100 px-2.5 py-1.5 rounded-lg transition cursor-pointer"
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
