import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowLeft } from "lucide-react";

export function PageHeader({
  eyebrow,
  title,
  description,
  backHref,
  backLabel,
  actions,
  meta,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  backHref?: string;
  backLabel?: string;
  actions?: ReactNode;
  meta?: ReactNode;
}) {
  return (
    <header className="ue-page-header">
      {backHref && backLabel && (
        <Link className="ue-breadcrumb-back" href={backHref}>
          <ArrowLeft size={16} aria-hidden="true" />
          <span>{backLabel}</span>
        </Link>
      )}
      <div className="ue-page-header-row">
        <div className="ue-page-header-copy">
          {eyebrow && <p className="ue-eyebrow">{eyebrow}</p>}
          <h1 className="ue-page-title">{title}</h1>
          {description && <p className="ue-page-subtitle">{description}</p>}
          {meta && <div className="ue-page-meta">{meta}</div>}
        </div>
        {actions && <div className="ue-page-actions">{actions}</div>}
      </div>
    </header>
  );
}
