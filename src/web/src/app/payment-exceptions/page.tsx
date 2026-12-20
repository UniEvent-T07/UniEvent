import { ManagementPageShell } from "@/app/_unievent/shell";
import PaymentExceptionsList from "@/components/payments/payment-exceptions-list";
import { PageHeader } from "@/components/ui";

export default function PaymentExceptionsPage() {
  return (
    <ManagementPageShell>
      <div className="ue-workspace-section">
        <PageHeader
          eyebrow="Quản trị viên · Đối soát thanh toán"
          title="Ngoại lệ thanh toán"
          description="Tra cứu biên nhận bất thường, thử phát lại vé, gửi lại email và ghi nhận hoàn tiền ngoài hệ thống."
        />
        <PaymentExceptionsList />
      </div>
    </ManagementPageShell>
  );
}
