import { FlaskConical } from "lucide-react";
import { notFound } from "next/navigation";
import { ApiRouteGuard } from "../_unievent/shell";
import DevLoginForm from "./dev-login-form";

export default function DevLoginPage() {
  if (process.env.NODE_ENV === "production") {
    notFound();
  }

  return (
    <ApiRouteGuard>
      <section className="ue-dev-login-card">
        <div className="ue-account-profile-head">
          <span className="ue-kpi-icon ue-kpi-icon-teal" aria-hidden="true">
            <FlaskConical size={20} />
          </span>
          <div>
            <h1>Đăng nhập thử</h1>
            <p className="muted-meta">
              Chỉ khả dụng trong môi trường phát triển cục bộ
            </p>
          </div>
        </div>
        <DevLoginForm />
      </section>
    </ApiRouteGuard>
  );
}
