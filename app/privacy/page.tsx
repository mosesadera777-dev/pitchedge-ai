import type { Metadata } from "next";
import LegalPage, { LegalSection } from "@/src/components/LegalPage";
import { getContactEmail } from "@/src/lib/contact";
import { pageMetadata } from "@/src/lib/site";

export const metadata: Metadata = pageMetadata({
  title: "Privacy Policy",
  description: "What PitchEdge AI stores about visitors (almost nothing), which cookies it uses and which third parties are involved.",
  path: "/privacy",
});

export default function PrivacyPage() {
  const contact = getContactEmail();
  return (
    <LegalPage
      title="Privacy Policy"
      intro="PitchEdge AI is designed to work without accounts, tracking or advertising. This policy describes the small amount of data involved in running the site."
    >
      <LegalSection title="No visitor accounts, analytics or ads">
        <p>
          Visitors do not sign up or log in. The site does not use analytics, advertising, social-media pixels or any
          other third-party tracking scripts, and it does not sell or share personal data.
        </p>
      </LegalSection>

      <LegalSection title="Cookies and local storage">
        <ul>
          <li><strong>Preferences</strong> — your data mode and bankroll setting are stored in your browser&apos;s local storage. They never leave your device and you can clear them at any time through your browser settings.</li>
          <li><strong>Operator session cookie</strong> — a strictly necessary, HttpOnly cookie (<code>pe_session</code>) is set only when the site operator signs in to manage the track record. It expires after 12 hours. Ordinary visitors never receive it.</li>
        </ul>
      </LegalSection>

      <LegalSection title="Server logs and security">
        <p>
          Like any website, the hosting provider processes technical request data — such as IP address, user agent
          and the page requested — to deliver pages, prevent abuse and keep the service secure. The application uses
          IP addresses transiently to rate-limit sign-in and write requests and does not store them in its database.
        </p>
      </LegalSection>

      <LegalSection title="Third parties">
        <ul>
          <li><strong>Hosting / CDN</strong> (for example Cloudflare or Vercel) — serves the site and processes request logs as described above.</li>
          <li><strong>football-data.org</strong> — team crests on the Standings page are loaded from <code>crests.football-data.org</code>, so your browser contacts that server when you view them.</li>
          <li>Match and player data are fetched server-side from football-data.org and API-Football; your browser does not contact those APIs and no visitor data is sent to them.</li>
        </ul>
      </LegalSection>

      <LegalSection title="Your rights">
        <p>
          Because the site does not create visitor profiles, there is usually no personal data to access, correct or
          delete. Depending on where you live (for example under the GDPR or CCPA), you may still have rights over
          data held in hosting logs.{" "}
          {contact ? (
            <>Contact the operator at <a href={`mailto:${contact}`}>{contact}</a>.</>
          ) : (
            <>Contact the operator of this website to exercise them.</>
          )}
        </p>
      </LegalSection>

      <LegalSection title="Children">
        <p>The site is intended for adults (18+) and is not directed at children.</p>
      </LegalSection>
    </LegalPage>
  );
}
