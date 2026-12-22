"use client";

import { Search, X } from "lucide-react";
import { useId } from "react";

export function SearchInput({
  label,
  value,
  onChange,
  placeholder = "Tìm kiếm…",
  variant = "default",
  hideLabel = false,
  id: providedId,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  variant?: "default" | "hero";
  hideLabel?: boolean;
  id?: string;
}) {
  const generatedId = useId();
  const id = providedId ?? generatedId;

  return (
    <div className={`ue-search-field ue-search-${variant}`}>
      <label htmlFor={id} className={hideLabel ? "sr-only" : "ue-field-label"}>
        {label}
      </label>
      <div className="ue-search-input-wrap">
        <Search size={18} className="ue-search-icon" aria-hidden="true" />
        <input
          id={id}
          type="search"
          value={value}
          placeholder={placeholder}
          onChange={(event) => onChange(event.target.value)}
          className="ue-search-input"
        />
        {value.length > 0 && (
          <button
            type="button"
            className="ue-search-clear"
            aria-label="Xóa từ khóa tìm kiếm"
            onClick={() => onChange("")}
          >
            <X size={16} aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
}
