
import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "FundFlox | Shop Money Tracker",
    template: "%s | FundFlox",
  },
  description:
    "A simple shop finance pilot for recording sales, cash received, expenses and daily sales goals.",
  applicationName: "FundFlox",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
