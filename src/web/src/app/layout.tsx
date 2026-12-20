import type { Metadata } from "next";
import { Be_Vietnam_Pro, JetBrains_Mono } from "next/font/google";
import type { ReactNode } from "react";
import { PublicDemoControls, PublicHeader, UniEventProvider } from "./_unievent/shell";
import "./globals.css";

const beVietnamPro = Be_Vietnam_Pro({
  subsets: ["vietnamese", "latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-sans",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "UniEvent · Cổng sự kiện & vé sinh viên",
  description: "Nền tảng quản lý đề xuất, duyệt sự kiện, phát hành và soát vé điện tử UniEvent.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="vi" className={`${beVietnamPro.variable} ${jetbrainsMono.variable}`}>
      <body>
        <UniEventProvider>
          <a className="skip-link" href="#main-content">Đến nội dung chính</a>
          <PublicHeader />
          <PublicDemoControls />
          <main className="page" id="main-content" tabIndex={-1}>{children}</main>
          <footer className="site-footer">
            <div className="site-footer-inner">
              <span className="site-footer-brand">UniEvent</span>
              <span>Hệ thống quản lý sự kiện và vé điện tử · Nhóm T07</span>
            </div>
          </footer>
        </UniEventProvider>
      </body>
    </html>
  );
}
