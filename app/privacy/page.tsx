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
      <LegalSection title="No visitor accounts, ads or tracking">
        <p>
          Visitors do not sign up or log in. The site does not use advertising, social-media pixels or cross-site
          tracking, and it does not sell or share personal data. If the operator enables it, Cloudflare Web Analytics
          counts page views without cookies, fingerprinting or storing IP addresses.
        </p>
      </LegalSection>

      <LegalSection title="Cookies and local storage">
        <ul>
          <li><strong>Preferences</strong> — your data mode and bankroll setting are stored in your browser&apos;s local storage. They never leave your device and you can clear them at any time through your browser settings.</li>
          <li><strong>Operator session cookie</strong> — a strictly necessary, HttpOnly cookie (<code>pe_session</code>) is set only when the site operator signs in to manage the track record. It expires after 12 hours. Ordinary visitors never receive it.</li>
          <li><strong>Bot-check pass</strong> — if the Jackpot Analyzer&apos;s bot check (Cloudflare Turnstile) is enabled, solving it sets a strictly necessary, HttpOnly cookie (<code>pe_human</code>) that contains only a signed expiry time, so you aren&apos;t asked again for 2 hours.</li>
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
          <li>Match and player data are fetched server-side from football-data.org, API-Football, Football-Data.co.uk, ClubElo and Open-Meteo (weather); your browser does not contact those APIs and no visitor data is sent to them.</li>
          <li><strong>Cloudflare Turnstile</strong> (only if enabled) — on the Jackpot Analyzer your browser loads a bot check from <code>challenges.cloudflare.com</code>, which processes technical signals (such as IP address and browser characteristics) to tell people from bots. See Cloudflare&apos;s privacy policy.</li>
          <li><strong>Cloudflare Web Analytics</strong> (only if enabled) — a small script from <code>static.cloudflareinsights.com</code> reports anonymous page-view and performance counts. No cookies are set.</li>
          <li><strong>Sentry</strong> (only if enabled) — when the site hits an error, the error message, code location and page path are sent to Sentry so the operator can fix it. No IP addresses, cookies, request contents or account details are sent, and emails or keys in error messages are redacted.</li>
          <li><strong>Telegram</strong> (only if enabled) — published slips and their results are posted to a public Telegram channel. No visitor data is involved.</li>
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
