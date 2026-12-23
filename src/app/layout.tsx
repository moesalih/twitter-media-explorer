import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { Providers } from "@/components/providers";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Twitter Media Explorer",
  description: "Paste a tweet link to explore media from the people who retweeted it.",
  icons: {
    icon: "/grid3x3-icon.png",
    apple: "/grid3x3-icon.png",
  },
};

// Mobile pass (plan step 11): device-width viewport — deliberately
// without maximumScale/userScalable so browser pinch-zoom stays
// available — plus viewportFit "cover" so the full-screen viewer and
// timeline overlays can use the safe-area insets (see .header-safe /
// .footer-safe in globals.css). Theme colors match the light/dark page
// backgrounds.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#171717" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className={`${geistSans.variable} ${geistMono.variable} antialiased font-sans`}>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
