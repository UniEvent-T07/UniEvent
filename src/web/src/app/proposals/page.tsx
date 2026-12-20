import ProposalList from "@/components/proposals/proposal-list";
import { ManagementPageShell } from "../_unievent/shell";

export default function ProposalsPage() {
  return (
    <ManagementPageShell>
      <ProposalList />
    </ManagementPageShell>
  );
}
