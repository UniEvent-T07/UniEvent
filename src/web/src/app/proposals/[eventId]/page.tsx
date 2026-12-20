import ProposalDetail from "@/components/proposals/proposal-detail";
import { ManagementPageShell } from "../../_unievent/shell";

export default async function ProposalDetailPage({
  params,
}: {
  params: Promise<{ eventId: string }>;
}) {
  const { eventId } = await params;
  return (
    <ManagementPageShell>
      <ProposalDetail eventId={eventId} />
    </ManagementPageShell>
  );
}
