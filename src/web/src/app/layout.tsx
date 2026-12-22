import type { Metadata } from "next";
import { Be_Vietnam_Pro, JetBrains_Mono } from "next/font/google";
import type { ReactNode } from "react";
import {
  PublicDemoControls,
  PublicHeader,
  SiteFooter,
  UniEventProvider,
} from "./_unievent/shell";
import "./globals.css";

const beVietnamPro = Be_Vietnam_Pro({
  subsets: ["latin", "vietnamese"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-sans",
  display: "swap",
});

const jetBrainsMono = JetBrains_Mono({
  subsets: ["latin", "vietnamese"],
  weight: ["400", "500", "600"],
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "UniEvent — Nền tảng sự kiện và vé điện tử sinh viên",
  description:
    "Khám phá sự kiện sinh viên, quản lý đề xuất CLB, thanh toán VietQR và check-in vé điện tử QR tại VNU-HCMUS.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="vi"
      className={`${beVietnamPro.variable} ${jetBrainsMono.variable}`}
    >
      <body>
        <UniEventProvider>
          <a className="skip-link" href="#main-content">
            Đến nội dung chính
          </a>
          <div className="app-shell">
            <PublicHeader />
            <PublicDemoControls />
            <main className="page" id="main-content" tabIndex={-1}>
              {children}
            </main>
            <SiteFooter />
          </div>
        </UniEventProvider>
      </body>
    </html>
  );
}
