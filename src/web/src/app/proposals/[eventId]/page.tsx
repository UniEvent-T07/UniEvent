import ProposalDetail from "@/components/proposals/proposal-detail";

export default async function ProposalDetailPage({
  params,
}: {
  params: Promise<{ eventId: string }>;
}) {
  const { eventId } = await params;
  return <ProposalDetail eventId={eventId} />;
}
