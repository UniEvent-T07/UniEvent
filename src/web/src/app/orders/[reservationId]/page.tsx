import { ApiRouteGuard } from "@/app/_unievent/shell";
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
    <ApiRouteGuard requireSession>
      <div className="stack">
        <OrderCheckoutView
          reservationId={reservationId}
          returnHint={returnHint}
        />
      </div>
    </ApiRouteGuard>
  );
}
