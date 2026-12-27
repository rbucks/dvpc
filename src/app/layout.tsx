import type { Metadata } from "next";
import { Anton, Archivo, Archivo_Narrow } from "next/font/google";
import { LostAccessNotice } from "@/components/LostAccessNotice";
import { getLostAccess } from "@/lib/session";
import "./globals.css";

const anton = Anton({
  weight: "400",
  subsets: ["latin"],
  variable: "--font-anton",
  display: "swap",
});

const archivo = Archivo({
  weight: ["400", "500", "600", "700", "800", "900"],
  subsets: ["latin"],
  variable: "--font-archivo",
  display: "swap",
});

const archivoNarrow = Archivo_Narrow({
  weight: ["400", "500", "600", "700"],
  subsets: ["latin"],
  variable: "--font-archivo-narrow",
  display: "swap",
});

export const metadata: Metadata = {
  title: "The 4CD Pitch Competition",
  description:
    "Pitch competition portal for the Contra Costa Community College District — sign up, apply, screen, and score live.",
  icons: {
    icon: "/assets/favicon.svg",
    apple: "/assets/favicon-180.png",
  },
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const lost = await getLostAccess();
  return (
    <html
      lang="en"
      className={`${anton.variable} ${archivo.variable} ${archivoNarrow.variable}`}
    >
      <body>
        {lost && <LostAccessNotice {...lost} />}
        {children}
      </body>
    </html>
  );
}
