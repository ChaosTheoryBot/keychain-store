import { Capabilities } from "@/components/home/capabilities";
import { ColorOptions } from "@/components/home/color-options";
import { Examples } from "@/components/home/examples";
import { Extras } from "@/components/home/extras";
import { Faq } from "@/components/home/faq";
import { FinalCta } from "@/components/home/final-cta";
import { Hero } from "@/components/home/hero";
import { HowItWorks } from "@/components/home/how-it-works";

export default function HomePage() {
  return (
    <>
      <Hero />
      <HowItWorks />
      <Examples />
      <Capabilities />
      <ColorOptions />
      <Extras />
      <Faq />
      <FinalCta />
    </>
  );
}
