"use client";

import { useEffect, useRef, useState } from "react";
import { AlertCircle, Check, Copy } from "lucide-react";

export async function copyToClipboard(text: string): Promise<boolean> {
  if (
    typeof navigator === "undefined" ||
    !navigator.clipboard ||
    typeof navigator.clipboard.writeText !== "function"
  ) {
    return false;
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function selectElementText(node: HTMLElement | null) {
  if (!node || typeof window === "undefined") return;
  try {
    const selection = window.getSelection?.();
    if (!selection) return;
    const range = document.createRange();
    range.selectNodeContents(node);
    selection.removeAllRanges();
    selection.addRange(range);
  } catch {
    // Selection fallback is best-effort only.
  }
}

export function CopyFieldRow({
  label,
  value,
  copyText,
  mono = false,
  ariaLabel,
}: {
  label: string;
  value: string;
  copyText: string;
  mono?: boolean;
  ariaLabel?: string;
}) {
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");
  const timerRef = useRef<number | null>(null);
  const valueRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  async function handleCopy() {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const ok = await copyToClipboard(copyText);
    if (ok) {
      setStatus("copied");
      timerRef.current = window.setTimeout(() => {
        setStatus("idle");
        timerRef.current = null;
      }, 2000);
    } else {
      setStatus("failed");
      selectElementText(valueRef.current);
    }
  }

  return (
    <div className="ue-copy-row-group">
      <div className="ue-copy-row">
        <div className="ue-copy-meta">
          <span className="ue-copy-label">{label}</span>
          {mono ? (
            <code
              ref={valueRef}
              className="ue-copy-value ue-selectable-code mono"
            >
              {value}
            </code>
          ) : (
            <span
              ref={valueRef}
              className="ue-copy-value ue-selectable-code"
            >
              {value}
            </span>
          )}
        </div>
        <button
          type="button"
          className="secondary ue-copy-btn"
          onClick={() => void handleCopy()}
          aria-label={ariaLabel ?? `Sao chép ${label.toLowerCase()}`}
        >
          {status === "copied" ? (
            <>
              <Check size={14} aria-hidden="true" />
              Đã chép
            </>
          ) : (
            <>
              <Copy size={14} aria-hidden="true" />
              Sao chép
            </>
          )}
        </button>
      </div>
      {status === "failed" && (
        <p className="ue-copy-feedback is-error" role="status">
          <AlertCircle size={13} aria-hidden="true" />
          <span>
            Không thể sao chép tự động — hãy chọn và sao chép thủ công nội dung
            bên trên.
          </span>
        </p>
      )}
    </div>
  );
}
