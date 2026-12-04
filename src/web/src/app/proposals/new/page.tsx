import Link from "next/link";
import ProposalForm from "@/components/proposals/proposal-form";

export default function NewProposalPage() {
  return (
    <div className="stack">
      <Link href="/proposals">← Danh sách đề xuất</Link>
      <h1>Tạo đề xuất sự kiện</h1>
      <ProposalForm />
    </div>
  );
}
