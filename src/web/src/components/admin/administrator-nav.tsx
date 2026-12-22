import Link from "next/link";
import { Building2, ScrollText, ShieldCheck, Users } from "lucide-react";

const sections = [
  { key: "roles", label: "Cấp quyền", Icon: ShieldCheck },
  { key: "organisations", label: "Tổ chức", Icon: Building2 },
  { key: "accounts", label: "Quản lý tài khoản", Icon: Users },
  { key: "audit", label: "Nhật ký thao tác", Icon: ScrollText },
] as const;

export default function AdministratorNav({
  current,
}: {
  current: (typeof sections)[number]["key"];
}) {
  return (
    <nav aria-label="Khu vực quản trị" className="ue-admin-tabs">
      {sections.map(({ key, label, Icon }) => (
        <Link
          key={key}
          href={`/admin/${key}`}
          className="ue-admin-tab"
          aria-current={key === current ? "page" : undefined}
        >
          <Icon size={15} aria-hidden="true" />
          <span>{label}</span>
        </Link>
      ))}
    </nav>
  );
}
