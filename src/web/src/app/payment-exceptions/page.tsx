import PaymentExceptionsList from "@/components/payments/payment-exceptions-list";

export default function PaymentExceptionsPage() {
  return (
    <div className="stack">
      <div>
        <p className="scope-label">Quản trị viên</p>
        <h1>Ngoại lệ thanh toán</h1>
      </div>
      <PaymentExceptionsList />
    </div>
  );
}
