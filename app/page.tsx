import type { Metadata } from "next";
import { Plus_Jakarta_Sans, Source_Serif_4 } from "next/font/google";
import LandingPage from "./_landing/LandingPage";

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-sans-ui",
  display: "swap",
});

const sourceSerif = Source_Serif_4({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-serif-display",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Fundflox | Know where your money goes",
  description:
    "See what came in, what you owe, and what’s safe to spend. Fundflox brings your daily cash flow into focus so you can plan your next move with confidence.",
};

export default function Home() {
  return (
    <LandingPage
      fontClassName={`${plusJakarta.variable} ${sourceSerif.variable}`}
    />
  );
}
