import QrScannerClient from "./qr-scanner-client";
import { ManagementPageShell } from "../_unievent/shell";

export default async function ScannerPage({
  searchParams,
}: {
  searchParams: Promise<{ eventId?: string | string[] }>;
}) {
  const resolved = await searchParams;
  const rawEventId = Array.isArray(resolved.eventId)
    ? resolved.eventId[0]
    : resolved.eventId;
  const initialEventId =
    typeof rawEventId === "string" && rawEventId.trim().length > 0
      ? rawEventId.trim()
      : undefined;

  return (
    <ManagementPageShell>
      <QrScannerClient initialEventId={initialEventId} />
    </ManagementPageShell>
  );
}
