import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeft, ShieldCheck } from 'lucide-react';

export const metadata: Metadata = {
  title: 'Privacy Policy',
  description:
    'Privacy Policy and Meta Platform Data handling practices for Travel Agent Enterprise Operations Console.',
};

export default function PrivacyPolicyPage() {
  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col font-sans">
      <header className="border-b border-zinc-800/80 bg-zinc-950/80 backdrop-blur-md sticky top-0 z-30 px-6 lg:px-12 py-4 flex items-center justify-between">
        <Link href="/" className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-tr from-indigo-600 to-violet-500 flex items-center justify-center font-bold text-white shadow-lg shadow-indigo-500/25">
            P
          </div>
          <div>
            <span className="font-bold text-sm tracking-tight text-white block">Travel Agent</span>
            <span className="text-[10px] text-zinc-400 block -mt-0.5">
              Enterprise Operations &amp; AI Concierge
            </span>
          </div>
        </Link>

        <div className="flex items-center gap-4 text-xs">
          <Link href="/" className="text-zinc-400 hover:text-zinc-200 transition inline-flex items-center gap-1.5">
            <ArrowLeft className="w-3.5 h-3.5" />
            Home
          </Link>
          <Link
            href="/console"
            className="bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-200 px-3 py-1.5 rounded-lg font-medium transition"
          >
            Console
          </Link>
        </div>
      </header>

      <main className="flex-1 max-w-4xl w-full mx-auto px-6 py-12 space-y-8">
        <div className="space-y-3 border-b border-zinc-800/80 pb-6">
          <div className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-400 uppercase tracking-wider">
            <ShieldCheck className="w-4 h-4" />
            Privacy &amp; Platform Compliance
          </div>
          <h1 className="text-3xl font-bold tracking-tight text-white">Privacy Policy</h1>
          <p className="text-xs text-zinc-400">Effective Date: December 3, 2026</p>
          <p className="text-sm text-zinc-300 leading-relaxed">
            This Privacy Policy explains how Travel Agent (&ldquo;the Platform&rdquo;, &ldquo;we&rdquo;, &ldquo;us&rdquo;) collects, uses, stores, and deletes data when travel agencies and authorized staff use the Enterprise Operations Console, Cloud Voice Telephony, and connected Lead Intake integrations including Meta (Facebook) Lead Ads.
          </p>
        </div>

        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-white">1. Overview</h2>
          <p className="text-sm text-zinc-300 leading-relaxed">
            Travel Agent provides a multi-tenant operations workspace enabling travel teams to manage customer enquiries, itineraries, cloud voice calls, and advertising lead submissions. Each organization operates inside a logically isolated workspace controlled by its designated workspace owners and administrators.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-white">2. Information We Collect</h2>
          <ul className="list-disc pl-5 space-y-2 text-sm text-zinc-300 leading-relaxed">
            <li>
              <strong className="text-zinc-100">Workspace &amp; Staff Account Information:</strong> Names, work email addresses, role assignments, and authentication credentials for team members invited to a workspace.
            </li>
            <li>
              <strong className="text-zinc-100">Cloud Voice Telephony, Recordings &amp; Transcripts:</strong> Inbound and outbound call metadata, call recordings, and AI-generated call transcripts when telephony features are enabled by your organization.
            </li>
            <li>
              <strong className="text-zinc-100">Customer Contacts, Enquiries &amp; Itineraries:</strong> Customer names, phone numbers, email addresses, travel preferences, enquiry notes, and itinerary proposals created or imported by your team.
            </li>
            <li>
              <strong className="text-zinc-100">Meta (Facebook) Platform Data:</strong> When a workspace administrator explicitly connects a Facebook account via Meta OAuth, we collect the administrator&apos;s Facebook user ID, profile name, avatar URL, selected Ad Account identifiers, campaign identifiers, connected Facebook Page identifiers and access tokens, and Lead Ads form submissions (`leadgen` events and submitted form fields).
            </li>
          </ul>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-white">3. How We Use Meta (Facebook) Platform Data</h2>
          <p className="text-sm text-zinc-300 leading-relaxed">
            Meta Platform Data retrieved through authorized permissions (<code className="text-xs bg-zinc-900 border border-zinc-800 px-1.5 py-0.5 rounded text-zinc-200">leads_retrieval</code>,{' '}
            <code className="text-xs bg-zinc-900 border border-zinc-800 px-1.5 py-0.5 rounded text-zinc-200">pages_show_list</code>,{' '}
            <code className="text-xs bg-zinc-900 border border-zinc-800 px-1.5 py-0.5 rounded text-zinc-200">pages_read_engagement</code>,{' '}
            <code className="text-xs bg-zinc-900 border border-zinc-800 px-1.5 py-0.5 rounded text-zinc-200">pages_manage_metadata</code>,{' '}
            <code className="text-xs bg-zinc-900 border border-zinc-800 px-1.5 py-0.5 rounded text-zinc-200">pages_manage_ads</code>, and{' '}
            <code className="text-xs bg-zinc-900 border border-zinc-800 px-1.5 py-0.5 rounded text-zinc-200">ads_management</code>) is used exclusively to:
          </p>
          <ul className="list-disc pl-5 space-y-2 text-sm text-zinc-300 leading-relaxed">
            <li>Display the administrator&apos;s eligible Facebook Pages, Ad Accounts, and Lead Ads campaigns for workspace configuration.</li>
            <li>Subscribe connected Pages to real-time <code className="text-xs bg-zinc-900 border border-zinc-800 px-1.5 py-0.5 rounded text-zinc-200">leadgen</code> webhook notifications and backfill recent missed leads.</li>
            <li>Import submitted lead contact details and form responses directly into the connecting organization&apos;s own CRM contacts and Enquiries pipeline.</li>
          </ul>
          <p className="text-sm text-zinc-300 leading-relaxed">
            We <strong className="text-zinc-100">never</strong> sell Meta Platform Data, share it with third-party data brokers or external advertisers, use it to build cross-tenant profiles, or share it across separate organizations on the Platform.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-white">4. Data Security &amp; Encryption</h2>
          <p className="text-sm text-zinc-300 leading-relaxed">
            OAuth user access tokens, Facebook Page access tokens, and integration secrets are encrypted at rest using AES-256-GCM envelope encryption. All network communication is protected with TLS in transit, inbound Meta webhooks are cryptographically verified with HMAC-SHA256 (<code className="text-xs bg-zinc-900 border border-zinc-800 px-1.5 py-0.5 rounded text-zinc-200">X-Hub-Signature-256</code>), workspace records are strictly isolated by organization ID, and administrative connection and deletion events are written to the workspace audit log.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-white">5. Data Retention &amp; User Data Deletion Instructions</h2>
          <p className="text-sm text-zinc-300 leading-relaxed">
            We retain lead and workspace records only as long as needed to deliver the CRM and travel operations service to your organization, or until deleted by your workspace administrator or via Meta revocation. You may revoke access and remove stored Facebook data in any of three ways:
          </p>
          <ol className="list-decimal pl-5 space-y-2 text-sm text-zinc-300 leading-relaxed">
            <li>
              <strong className="text-zinc-100">Self-Service Disconnect:</strong> Open{' '}
              <span className="text-zinc-100 font-medium">Settings &rarr; Meta Ads</span> in the Console and click <span className="text-zinc-100 font-medium">Disconnect</span> on any Page or Facebook account to unsubscribe webhooks, revoke permissions, and delete stored OAuth tokens immediately.
            </li>
            <li>
              <strong className="text-zinc-100">Facebook Settings Removal &amp; Automated Callback:</strong> Remove the app from your Facebook Business Integrations settings. Meta automatically invokes our Deauthorize (<code className="text-xs bg-zinc-900 border border-zinc-800 px-1.5 py-0.5 rounded text-zinc-200">/api/v1/webhooks/meta/deauthorize</code>) and Data Deletion (<code className="text-xs bg-zinc-900 border border-zinc-800 px-1.5 py-0.5 rounded text-zinc-200">/api/v1/webhooks/meta/data-deletion</code>) endpoints, which purge stored Meta credentials and return a unique confirmation code and status tracking URL.
            </li>
            <li>
              <strong className="text-zinc-100">Direct Erasure Request:</strong> Contact your workspace owner/administrator or platform support to request deletion of specific customer enquiries, contacts, or workspace records.
            </li>
          </ol>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-white">6. Changes &amp; Contact</h2>
          <p className="text-sm text-zinc-300 leading-relaxed">
            We may update this Privacy Policy periodically to reflect platform improvements or regulatory requirements, updating the effective date at the top of this page. For privacy inquiries or data deletion requests, contact your workspace administrator or reach out via your organization&apos;s designated support channel.
          </p>
        </section>
      </main>

      <footer className="border-t border-zinc-800/80 py-6 px-6 lg:px-12 bg-zinc-950 text-xs text-zinc-500 flex flex-col sm:flex-row items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          <span className="font-bold text-zinc-300">Travel Agent</span>
          <span>•</span>
          <span>Enterprise Operations &amp; Travel Concierge</span>
        </div>
        <div className="flex items-center gap-6">
          <Link href="/" className="hover:text-zinc-300 transition">Home</Link>
          <Link href="/privacy" className="text-zinc-300 font-medium">Privacy Policy</Link>
          <Link href="/terms" className="hover:text-zinc-300 transition">Terms</Link>
          <Link href="/console" className="hover:text-zinc-300 transition">Console</Link>
        </div>
      </footer>
    </div>
  );
}
