import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Annotated Conversation",
  description:
    "A new way to talk with AI about images — the image is the shared object, and both sides annotate it in layers.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
