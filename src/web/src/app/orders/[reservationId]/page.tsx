import OrderCheckoutView from "./order-checkout-view";

export default async function OrderCheckoutPage({
  params,
  searchParams,
}: {
  params: Promise<{ reservationId: string }>;
  searchParams: Promise<{ return?: string; status?: string }>;
}) {
  const { reservationId } = await params;
  const query = await searchParams;
  const returnHint = query.return ?? query.status ?? null;

  return (
    <main className="page">
      <h1>Thanh toán &amp; trạng thái đơn giữ vé</h1>
      <OrderCheckoutView
        reservationId={reservationId}
        returnHint={returnHint}
      />
    </main>
  );
}
