import Link from "next/link";
import ProposalForm from "@/components/proposals/proposal-form";

export default async function EditProposalPage({
  params,
}: {
  params: Promise<{ eventId: string }>;
}) {
  const { eventId } = await params;
  return (
    <div className="stack">
      <Link className="back-link" href={`/proposals/${eventId}`}>← Chi tiết đề xuất</Link>
      <h1>Chỉnh sửa đề xuất</h1>
      <ProposalForm eventId={eventId} />
    </div>
  );
}
