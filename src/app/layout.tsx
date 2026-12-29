import type { Metadata } from "next";
import { DM_Mono, Inter } from "next/font/google";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  weight: ["400", "500", "600", "700"],
  display: "swap",
});

const dmMono = DM_Mono({
  subsets: ["latin"],
  variable: "--font-dm-mono",
  weight: ["400", "500"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "TickDesk · Quantitative Strategy Tester",
  description:
    "Private web app for testing trading strategies written in plain English on real Dukascopy tick data.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`${inter.variable} ${dmMono.variable} dark`}>
      <body className="bg-[var(--td-bg)] text-[var(--td-text)] antialiased">
        {children}
      </body>
    </html>
  );
}
