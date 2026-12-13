"use client";

import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import styles from "./confirm-modal.module.css";

type ConfirmModalProps = {
  open: boolean;
  titleId: string;
  descId: string;
  title: string;
  description: ReactNode;
  confirmLabel: string;
  busyLabel: string;
  cancelLabel?: string;
  isBusy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  returnFocusRef: RefObject<HTMLElement | null>;
  fallbackFocusRef: RefObject<HTMLElement | null>;
  secondaryFallbackFocusRef?: RefObject<HTMLElement | null>;
};

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

type SavedOutsideState = {
  element: HTMLElement;
  hadInert: boolean;
  prevAriaHidden: string | null;
};

function setElementInert(element: HTMLElement, value: boolean) {
  const supportsNativeInert = "inert" in HTMLElement.prototype;
  if (supportsNativeInert) {
    element.inert = value;
  } else {
    if (value) {
      element.setAttribute("inert", "");
    } else {
      element.removeAttribute("inert");
    }
    (element as HTMLElement & { inert?: boolean }).inert = value;
  }
}

function lockOutsideSubtrees(dialog: HTMLElement): () => void {
  const saved: SavedOutsideState[] = [];
  let current: HTMLElement | null = dialog;

  while (current && current !== document.body && current.parentElement) {
    const parent: HTMLElement = current.parentElement;
    for (const child of Array.from(parent.children)) {
      if (child === current || !(child instanceof HTMLElement)) continue;
      if (child.tagName === "SCRIPT" || child.tagName === "STYLE") continue;

      const hadInert =
        child.hasAttribute("inert") ||
        Boolean((child as HTMLElement & { inert?: boolean }).inert);
      const prevAriaHidden = child.getAttribute("aria-hidden");
      saved.push({ element: child, hadInert, prevAriaHidden });

      setElementInert(child, true);
      child.setAttribute("aria-hidden", "true");
    }
    current = parent;
  }

  return () => {
    for (let i = saved.length - 1; i >= 0; i -= 1) {
      const entry = saved[i];
      setElementInert(entry.element, entry.hadInert);
      if (entry.prevAriaHidden === null) {
        entry.element.removeAttribute("aria-hidden");
      } else {
        entry.element.setAttribute("aria-hidden", entry.prevAriaHidden);
      }
    }
  };
}

export default function ConfirmModal({
  open,
  titleId,
  descId,
  title,
  description,
  confirmLabel,
  busyLabel,
  cancelLabel = "Hủy",
  isBusy,
  onConfirm,
  onCancel,
  returnFocusRef,
  fallbackFocusRef,
  secondaryFallbackFocusRef,
}: ConfirmModalProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const confirmBtnRef = useRef<HTMLButtonElement | null>(null);
  const wasOpenRef = useRef(false);
  const isBusyRef = useRef(isBusy);
  const onCancelRef = useRef(onCancel);

  useEffect(() => {
    isBusyRef.current = isBusy;
    onCancelRef.current = onCancel;
  }, [isBusy, onCancel]);

  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (typeof dialog.showModal === "function") {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else {
      dialog.setAttribute("open", "");
    }

    const restoreOutside = lockOutsideSubtrees(dialog);
    confirmBtnRef.current?.focus();

    function handleDialogCancel(event: Event) {
      event.preventDefault();
      if (!isBusyRef.current) {
        onCancelRef.current();
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        if (!isBusyRef.current) {
          onCancelRef.current();
        }
        return;
      }

      if (event.key === "Tab" && dialogRef.current) {
        const focusables = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
        );
        if (focusables.length === 0) {
          event.preventDefault();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;

        if (event.shiftKey) {
          if (
            !active ||
            active === first ||
            !dialogRef.current.contains(active)
          ) {
            event.preventDefault();
            last.focus();
          }
        } else if (
          !active ||
          active === last ||
          !dialogRef.current.contains(active)
        ) {
          event.preventDefault();
          first.focus();
        }
      }
    }

    dialog.addEventListener("cancel", handleDialogCancel);
    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      dialog.removeEventListener("cancel", handleDialogCancel);
      restoreOutside();
      if (typeof dialog.close === "function") {
        if (dialog.open) {
          dialog.close();
        }
      } else {
        dialog.removeAttribute("open");
      }
    };
  }, [open]);

  useEffect(() => {
    if (open) {
      wasOpenRef.current = true;
      return;
    }

    if (wasOpenRef.current) {
      wasOpenRef.current = false;
      const trigger = returnFocusRef.current;
      if (
        trigger &&
        document.contains(trigger) &&
        !(trigger as HTMLButtonElement).disabled
      ) {
        trigger.focus();
      } else if (
        fallbackFocusRef.current &&
        document.contains(fallbackFocusRef.current)
      ) {
        fallbackFocusRef.current.focus();
      } else {
        secondaryFallbackFocusRef?.current?.focus();
      }
    }
  }, [
    open,
    returnFocusRef,
    fallbackFocusRef,
    secondaryFallbackFocusRef,
  ]);

  if (!open) return null;

  return (
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descId}
      onClick={(event) => {
        if (event.target === event.currentTarget && !isBusy) {
          onCancel();
        }
      }}
    >
      <div className={`confirm-box stack ${styles.surface}`}>
        <h2 id={titleId}>{title}</h2>
        <p id={descId}>{description}</p>
        <div className="button-row">
          <button
            ref={confirmBtnRef}
            type="button"
            disabled={isBusy}
            onClick={onConfirm}
          >
            {isBusy ? busyLabel : confirmLabel}
          </button>
          <button
            type="button"
            className="button-secondary"
            disabled={isBusy}
            onClick={onCancel}
          >
            {cancelLabel}
          </button>
        </div>
      </div>
    </dialog>
  );
}
