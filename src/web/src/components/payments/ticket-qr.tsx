"use client";

import Image from "next/image";
import qrcode from "qrcode-generator";

export function TicketQr({
  value,
  alt,
}: {
  value: string;
  alt: string;
}) {
  const qr = qrcode(0, "M");
  qr.addData(value);
  qr.make();
  return (
    <Image
      className="sample-qr"
      src={qr.createDataURL(6, 24)}
      alt={alt}
      width={220}
      height={220}
      unoptimized
    />
  );
}
