import { useId, useLayoutEffect, useRef } from 'react';

export default function AdminDialog({ title, onCancel, children }) {
  const titleId = useId();
  const dialogRef = useRef(null);
  const titleRef = useRef(null);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    const trigger = document.activeElement;
    dialog.showModal();
    titleRef.current.focus({ preventScroll: true });
    return () => {
      dialog.close();
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className="admin-modal no-print"
      aria-labelledby={titleId}
      onCancel={event => {
        event.preventDefault();
        onCancel();
      }}
    >
      <h2 id={titleId} ref={titleRef} tabIndex={-1}>{title}</h2>
      {children}
    </dialog>
  );
}
