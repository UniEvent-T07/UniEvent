import PaymentExceptionDetailView from "@/components/payments/payment-exception-detail";

export default async function PaymentExceptionDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <PaymentExceptionDetailView exceptionId={id} />;
}
