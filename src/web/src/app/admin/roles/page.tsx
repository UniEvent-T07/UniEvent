import { ManagementPageShell } from "@/app/_unievent/shell";
import AdministratorRolesManager from "@/components/roles/admin-roles-manager";

export default function AdministratorRolesPage() {
  return (
    <ManagementPageShell>
      <AdministratorRolesManager />
    </ManagementPageShell>
  );
}
