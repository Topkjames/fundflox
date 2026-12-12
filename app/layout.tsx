
import type { Metadata } from "next";
import DisplayPreferences from "./DisplayPreferences";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "FundFlox | Business Money Planner",
    template: "%s | FundFlox",
  },
  description:
    "A clear daily money plan for tracking business income, bills, and spending.",
  applicationName: "FundFlox",
  icons: {
    icon: "/fundflox-symbol.png",
    apple: "/fundflox-symbol.png",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col">
        {children}
        <DisplayPreferences />
      </body>
    </html>
  );
}
