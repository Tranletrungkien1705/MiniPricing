import React, { useEffect, useRef } from 'react';

export function ModalBackdrop({ onClose, className = 'modal-backdrop', children }) {
  const downOnBackdrop = useRef(false);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className={className}
      role="dialog"
      aria-modal="true"
      onMouseDown={(e) => {
        downOnBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (downOnBackdrop.current && e.target === e.currentTarget) onClose?.();
        downOnBackdrop.current = false;
      }}
    >
      {children}
    </div>
  );
}
