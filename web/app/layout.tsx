import type { Metadata } from "next";
import { Inter } from "next/font/google";
import { cookies } from "next/headers";
import { asTheme, THEME_COOKIE } from "@/lib/theme";
import "./globals.css";

// The design calls for D-DIN; Inter with wide tracking is its documented substitute.
const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });

export const metadata: Metadata = {
  title: { default: "Omie Version Control", template: "%s · Omie" },
  description: "ovc repositories, changesets and access tokens",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const theme = asTheme((await cookies()).get(THEME_COOKIE)?.value);
  return (
    <html lang="en" className={inter.variable} data-theme={theme}>
      <body className="min-h-screen font-sans">{children}</body>
    </html>
  );
}
