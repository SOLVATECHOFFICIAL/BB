import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

let openModalCount = 0;
let savedBodyOverflow = '';
let savedHtmlOverflow = '';

function lockPageScroll() {
  if (typeof document === 'undefined') return;
  if (openModalCount === 0) {
    savedBodyOverflow = document.body.style.overflow;
    savedHtmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
  }
  openModalCount += 1;
}

function unlockPageScroll() {
  if (typeof document === 'undefined') return;
  openModalCount = Math.max(0, openModalCount - 1);
  if (openModalCount === 0) {
    document.body.style.overflow = savedBodyOverflow;
    document.documentElement.style.overflow = savedHtmlOverflow;
  }
}

export function useBodyScrollLock(locked: boolean): void {
  useEffect(() => {
    if (!locked) return;
    lockPageScroll();
    return () => {
      unlockPageScroll();
    };
  }, [locked]);
}

interface ModalPortalProps {
  children: ReactNode;
  lockScroll?: boolean;
}

export function ModalPortal({ children, lockScroll = true }: ModalPortalProps) {
  useBodyScrollLock(lockScroll);
  if (typeof document === 'undefined') {
    return null;
  }
  return createPortal(children, document.body);
}
