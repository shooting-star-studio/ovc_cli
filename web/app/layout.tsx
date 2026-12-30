import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";

// The design calls for D-DIN; Inter with wide tracking is its documented substitute.
const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });

export const metadata: Metadata = {
  title: { default: "ovc", template: "%s · ovc" },
  description: "ovc repositories, changesets and access tokens",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={inter.variable}>
      <body className="min-h-screen font-sans">{children}</body>
    </html>
  );
}
