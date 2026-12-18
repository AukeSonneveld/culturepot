import "@fontsource-variable/dm-sans";
import "@fontsource-variable/fraunces/opsz.css";
import type { Metadata, Viewport } from "next";
import { Footer } from "@/components/Footer";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "The Culture Pot", template: "%s · The Culture Pot" },
  description: "What your colleagues watched, read and ate, and what they want to try.",
};

export const viewport: Viewport = { themeColor: "#29061B" };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
        {children}
        <Footer />
      </body>
    </html>
  );
}
