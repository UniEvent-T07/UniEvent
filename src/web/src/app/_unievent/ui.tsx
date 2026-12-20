"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { EventStatusBadge } from "../../components/ui/status-badge";
import { eventLabels } from "./fixtures";
import type { EventStatus } from "./fixtures";

export function Badge({ status }: { status: EventStatus }) {
  return <EventStatusBadge status={status} label={eventLabels[status]} />;
}

export function Confirm({
  title,
  children,
  label,
  onConfirm,
  onClose,
}: {
  title: string;
  children: ReactNode;
  label: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const node = dialog.current;
    const trigger = document.activeElement;
    node?.showModal();
    cancel.current?.focus();
    return () => {
      node?.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby="confirmation-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <h2 id="confirmation-title">{title}</h2>
      <div className="stack">{children}</div>
      <div className="actions">
        <button ref={cancel} className="secondary" onClick={onClose}>
          Hủy
        </button>
        <button onClick={onConfirm}>{label}</button>
      </div>
    </dialog>
  );
}

export function DataTable({
  caption,
  headings,
  rows,
}: {
  caption: string;
  headings: string[];
  rows: ReactNode[][];
}) {
  if (!rows.length)
    return (
      <div className="panel empty-state">
        <p>Chưa có dữ liệu.</p>
      </div>
    );
  return (
    <div
      className="table-region"
      tabIndex={0}
      role="region"
      aria-label={caption}
    >
      <table>
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {headings.map((label) => (
              <th key={label} scope="col">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index}>
              {row.map((value, column) => (
                <td key={headings[column]}>
                  <span className="cell-label" aria-hidden="true">
                    {headings[column]}
                  </span>
                  <div className="cell-value">{value}</div>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function StateError({ message }: { message: string }) {
  if (!message) return null;
  return (
    <div className="feedback error" role="alert">
      {message}
    </div>
  );
}

export function Forbidden() {
  return (
    <div className="feedback error" role="alert">
      Bạn không có quyền hoặc phạm vi để mở trang này.{" "}
      <Link href="/me">Về Tài khoản</Link>
    </div>
  );
}

export function useFieldErrors() {
  const [errors, setErrors] = useState<Record<string, string>>({});
  function show(form: HTMLFormElement, next: Record<string, string>) {
    setErrors(next);
    const name = Object.keys(next)[0];
    if (!name) return false;
    const field = form.elements.namedItem(name);
    if (field instanceof HTMLElement) field.focus();
    return true;
  }
  return { errors, show, clear: () => setErrors({}) };
}

export function fieldError(errors: Record<string, string>, name: string) {
  return errors[name]
    ? { "aria-invalid": true, "aria-describedby": name + "-error" }
    : {};
}

export function FieldError({
  name,
  errors,
}: {
  name: string;
  errors: Record<string, string>;
}) {
  return errors[name] ? (
    <small id={name + "-error"} className="field-error" role="alert">
      {errors[name]}
    </small>
  ) : null;
}
