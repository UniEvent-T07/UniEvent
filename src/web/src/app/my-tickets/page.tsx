import MyTicketsList from "@/components/payments/my-tickets-list";

export default function MyTicketsPage() {
  return (
    <div className="stack">
      <div>
        <p className="scope-label">Người tham dự</p>
        <h1>Vé của tôi</h1>
      </div>
      <MyTicketsList />
    </div>
  );
}
