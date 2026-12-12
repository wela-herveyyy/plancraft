import type { Metadata, Viewport } from "next";
import { Fira_Code, Instrument_Sans, Sora } from "next/font/google";
import "./globals.css";

const sora = Sora({
  subsets: ["latin"],
  variable: "--font-sora",
  weight: ["500", "600", "700"],
});

const instrumentSans = Instrument_Sans({
  subsets: ["latin"],
  variable: "--font-instrument",
  weight: ["400", "500", "600"],
});

const firaCode = Fira_Code({
  subsets: ["latin"],
  variable: "--font-fira-code",
  weight: ["400", "500", "600"],
});

export const metadata: Metadata = {
  title: "PlanCraft — AI Floorplan Studio & DXF Export",
  description:
    "Conversational multi-floor architectural floorplan studio with live interactive blueprint preview and clean AutoCAD DXF export.",
};

export const viewport: Viewport = {
  colorScheme: "light dark",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${sora.variable} ${instrumentSans.variable} ${firaCode.variable}`}
    >
      <body className="antialiased min-h-dvh">{children}</body>
    </html>
  );
}
