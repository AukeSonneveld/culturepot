import "@fontsource-variable/dm-sans";
import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { Footer } from "@/components/Footer";
import "./globals.css";

const apris = localFont({
  src: "./fonts/Apris-Black.otf",
  weight: "900",
  variable: "--font-apris",
  display: "swap",
});

export const metadata: Metadata = {
  title: { default: "The Culture Pot", template: "%s · The Culture Pot" },
  description: "What your colleagues watched, read and ate, and what they want to try.",
};

export const viewport: Viewport = { themeColor: "#29061B" };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={apris.variable}>
      <body>
        {children}
        <Footer />
      </body>
    </html>
  );
}
