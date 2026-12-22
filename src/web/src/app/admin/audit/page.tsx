import { ManagementPageShell } from "@/app/_unievent/shell";
import AdministratorAuditLogsViewer from "@/components/admin/admin-audit-logs-viewer";

export default function AdministratorAuditPage() {
  return (
    <ManagementPageShell>
      <AdministratorAuditLogsViewer />
    </ManagementPageShell>
  );
}
