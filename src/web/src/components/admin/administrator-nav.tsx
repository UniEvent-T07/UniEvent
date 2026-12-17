import Link from "next/link";

const sections = {
  roles: "Cấp quyền",
  organisations: "Tổ chức",
  accounts: "Quản lý tài khoản",
  audit: "Nhật ký thao tác",
};

export default function AdministratorNav({
  current,
}: {
  current: keyof typeof sections;
}) {
  return (
    <nav aria-label="Khu vực quản trị" className="tabs">
      {Object.entries(sections).map(([path, label]) => (
        <Link
          key={path}
          href={`/admin/${path}`}
          aria-current={path === current ? "page" : undefined}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
