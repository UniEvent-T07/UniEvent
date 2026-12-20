import type { Metadata } from "next";
import type { ReactNode } from "react";
import { PublicDemoControls, PublicHeader, UniEventProvider } from "./_unievent/shell";
import "./globals.css";

export const metadata: Metadata = {
  title: "UniEvent",
  description: "Danh sách sự kiện công khai của UniEvent",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="vi">
      <body>
        <UniEventProvider>
          <a className="skip-link" href="#main-content">Đến nội dung chính</a>
          <PublicHeader />
          <PublicDemoControls />
          <main className="page" id="main-content" tabIndex={-1}>{children}</main>
        </UniEventProvider>
      </body>
    </html>
  );
}
