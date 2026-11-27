import type { Metadata, Viewport } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans, Instrument_Serif, Source_Serif_4 } from "next/font/google";
import "./globals.css";

const plexMono = IBM_Plex_Mono({ variable: "--font-plex-mono", subsets: ["latin"], weight: ["400", "500"] });
const sourceSerif = Source_Serif_4({ variable: "--font-source-serif", subsets: ["latin"], weight: ["400", "600"] });
const plex = IBM_Plex_Sans({ variable: "--font-plex", subsets: ["latin"], weight: ["400", "500", "600"] });
const instrument = Instrument_Serif({ variable: "--font-instrument", subsets: ["latin"], weight: "400" });

export const metadata: Metadata = {
  title: "Edward.co client support: engagements, invoices and contracts",
  description: "Chat or talk to Nova about your Edward.co hours, invoices, contracts and SLA, with a hand-over to a consultant when needed.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f6f5f2" },
    { media: "(prefers-color-scheme: dark)", color: "#121110" },
  ],
};

// Decide before first paint whether the intro plays (once a visit, never under
// reduced motion; ?intro forces it). Without script nothing is hidden.
const introScript = `try{var r=document.documentElement,q=location.search.indexOf('intro')>-1,m=matchMedia('(prefers-reduced-motion: reduce)').matches,s=sessionStorage.getItem('edwardco.intro');r.dataset.intro=(q||(!m&&!s))?'play':'skip'}catch(e){}`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${plex.variable} ${plexMono.variable} ${instrument.variable} ${sourceSerif.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: introScript }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
