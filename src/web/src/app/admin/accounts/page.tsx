import { ManagementPageShell } from "@/app/_unievent/shell";
import AdministratorAccountsManager from "@/components/admin/admin-accounts-manager";

export default function AdministratorAccountsPage() {
  return (
    <ManagementPageShell>
      <AdministratorAccountsManager />
    </ManagementPageShell>
  );
}
