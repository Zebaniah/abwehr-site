import "./globals.css";

export const metadata = {
  title: "Luftwaffe Abwehr",
  description: "Protected LUFT intelligence frontend with local account authentication.",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
