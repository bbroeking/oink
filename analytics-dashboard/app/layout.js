// The generated layer first — tokens, then primitives, then this surface's
// own layout. Both files are emitted from constants/theme.ts by
// `npm run build:tokens`; never hand-edit them. (design-system-spec §3 rule 7)
import "./tokens.css";
import "./sticker.css";
import "./globals.css";

export const metadata = {
  title: "Tickle the Pig — Analytics",
  description: "Internal usage dashboard",
};

export const viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Caprasimo&family=Fredoka:wght@700&family=Nunito:wght@700;800;900&family=Patrick+Hand&display=swap"
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
