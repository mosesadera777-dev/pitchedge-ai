import type { Metadata } from "next";
import LegalPage, { LegalSection } from "@/src/components/LegalPage";
import { DISCLAIMER_TEXT } from "@/src/components/ui/Disclaimer";
import { getContactEmail } from "@/src/lib/contact";
import { pageMetadata } from "@/src/lib/site";

export const metadata: Metadata = pageMetadata({
  title: "Terms of Use",
  description: "The terms for using PitchEdge AI: informational statistics only, no betting advice, no warranties, and responsible use.",
  path: "/terms",
});

export default function TermsPage() {
  const contact = getContactEmail();
  return (
    <LegalPage
      title="Terms of Use"
      intro="By using PitchEdge AI you agree to these terms. If you do not agree, please do not use the site."
    >
      <LegalSection title="1. Informational use only">
        <p>{DISCLAIMER_TEXT}</p>
        <p>
          Nothing on this site is an offer, solicitation or recommendation to place a bet or make any financial
          decision. PitchEdge AI is not a bookmaker, does not accept wagers and is not affiliated with any betting
          operator, league or club.
        </p>
      </LegalSection>

      <LegalSection title="2. Age and local law">
        <p>
          You must be at least 18 years old (or the legal age in your jurisdiction, if higher) to use the site in
          connection with any gambling activity. You are responsible for complying with the laws that apply where you
          live. If gambling is causing you problems, free confidential help is available from organisations such as
          BeGambleAware (begambleaware.org) and the National Council on Problem Gambling (ncpgambling.org).
        </p>
      </LegalSection>

      <LegalSection title="3. Data accuracy and availability">
        <p>
          Fixtures, results and statistics come from third-party providers and may be delayed, incomplete or wrong.
          The service is provided &ldquo;as is&rdquo; and &ldquo;as available&rdquo;, without warranties of any kind,
          and may change or be unavailable at any time.
        </p>
      </LegalSection>

      <LegalSection title="4. Limitation of liability">
        <p>
          To the fullest extent permitted by law, the operator of PitchEdge AI is not liable for any loss or damage —
          including betting or financial losses — arising from your use of, or reliance on, the site or its content.
        </p>
      </LegalSection>

      <LegalSection title="5. Acceptable use">
        <ul>
          <li>Do not attempt to access the operator area, bypass security controls or interfere with the service.</li>
          <li>Do not scrape or query the site in a way that places unreasonable load on it or its data providers.</li>
          <li>Club names and crests belong to their respective owners and are shown for identification only.</li>
        </ul>
      </LegalSection>

      <LegalSection title="6. Changes">
        <p>
          These terms may be updated from time to time; the date at the top shows the latest revision.{" "}
          {contact ? (
            <>Questions: <a href={`mailto:${contact}`}>{contact}</a>.</>
          ) : (
            <>Questions can be sent to the operator of this website.</>
          )}
        </p>
      </LegalSection>
    </LegalPage>
  );
}
