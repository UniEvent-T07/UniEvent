import Link from "next/link";
import ReviewHistory from "@/components/reviews/review-history";

export default function ReviewHistoryPage() {
  return (
    <div className="stack">
      <Link className="back-link" href="/reviews">← Hàng đợi duyệt</Link>
      <h1>Lịch sử quyết định duyệt</h1>
      <ReviewHistory />
    </div>
  );
}
