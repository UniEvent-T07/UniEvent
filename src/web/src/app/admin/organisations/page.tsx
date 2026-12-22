import { ManagementPageShell } from "@/app/_unievent/shell";
import AdministratorOrganisationsManager from "@/components/admin/admin-organisations-manager";

export default function AdministratorOrganisationsPage() {
  return (
    <ManagementPageShell>
      <AdministratorOrganisationsManager />
    </ManagementPageShell>
  );
}
