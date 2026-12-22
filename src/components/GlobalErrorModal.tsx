import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import {
  dismissErrorPopup,
  subscribeErrorPopup,
  type ErrorPopupPayload,
} from '../utils/errorPopup';
import { ModalPortal } from './ModalPortal';

export function GlobalErrorModal() {
  const [popup, setPopup] = useState<ErrorPopupPayload | null>(null);
  const okButtonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    return subscribeErrorPopup(setPopup);
  }, []);

  useEffect(() => {
    if (!popup) return;
    okButtonRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        dismissErrorPopup();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [popup]);

  if (!popup) return null;

  return (
    <ModalPortal>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="global-error-modal-title"
        aria-describedby="global-error-modal-message"
        data-testid="global-error-modal"
        className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 overscroll-contain touch-none"
        onClick={(event) => {
          if (event.target === event.currentTarget) {
            dismissErrorPopup();
          }
        }}
      >
        <div className="relative w-full max-w-md rounded-2xl bg-[#12121A] border border-rose-500/45 p-6 shadow-2xl space-y-5 touch-auto">
          <button
            type="button"
            aria-label="Close error dialog"
            onClick={dismissErrorPopup}
            className="absolute right-3.5 top-3.5 w-8 h-8 rounded-lg flex items-center justify-center text-zinc-400 hover:text-white hover:bg-zinc-800/80 transition-colors"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>

          <div className="flex flex-col items-center text-center space-y-3 pt-1">
            <div className="w-14 h-14 rounded-2xl bg-rose-500/15 border border-rose-500/40 flex items-center justify-center">
              <AlertTriangle className="w-7 h-7 text-rose-400" aria-hidden="true" />
            </div>
            <div className="space-y-1.5 w-full">
              <h2
                id="global-error-modal-title"
                className="text-lg font-bold text-white tracking-tight"
              >
                {popup.title}
              </h2>
              <p
                id="global-error-modal-message"
                className="text-sm text-rose-100/90 leading-relaxed break-words max-h-[50vh] overflow-y-auto"
              >
                {popup.message}
              </p>
            </div>
          </div>

          <button
            ref={okButtonRef}
            type="button"
            onClick={dismissErrorPopup}
            className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-sm font-semibold text-white transition-colors"
          >
            OK
          </button>
        </div>
      </div>
    </ModalPortal>
  );
}
