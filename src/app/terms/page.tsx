import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeft, FileText } from 'lucide-react';

export const metadata: Metadata = {
  title: 'Terms of Service',
  description:
    'Terms of Service governing access and use of the Travel Agent Enterprise Operations Console and integrations.',
};

export default function TermsOfServicePage() {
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
          <div className="inline-flex items-center gap-2 text-xs font-semibold text-indigo-400 uppercase tracking-wider">
            <FileText className="w-4 h-4" />
            Service Terms
          </div>
          <h1 className="text-3xl font-bold tracking-tight text-white">Terms of Service</h1>
          <p className="text-xs text-zinc-400">Effective Date: December 3, 2026</p>
          <p className="text-sm text-zinc-300 leading-relaxed">
            These Terms of Service govern your organization&apos;s access to and use of the Travel Agent Enterprise Operations Console, Telephony services, and connected advertising lead integrations.
          </p>
        </div>

        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-white">1. Acceptance of Terms</h2>
          <p className="text-sm text-zinc-300 leading-relaxed">
            By accessing or using Travel Agent, or by connecting third-party accounts such as Meta (Facebook) Ads to your workspace, you agree to be bound by these Terms and represent that you have authority to bind your organization.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-white">2. Workspace &amp; Role Responsibilities</h2>
          <p className="text-sm text-zinc-300 leading-relaxed">
            Workspace owners and administrators are responsible for managing staff memberships, role-based access permissions, API keys, and connected external accounts. You must safeguard login credentials and immediately notify your administrator if unauthorized access is suspected.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-white">3. Telephony &amp; Lead Intake Compliance</h2>
          <p className="text-sm text-zinc-300 leading-relaxed">
            You agree to obtain all required customer consents and provide legally required notices (including call-recording disclosures and lead-form privacy notices) before placing calls, recording conversations, or ingesting leads into the Platform. You may only use imported leads for lawful customer follow-up and travel service fulfillment.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-white">4. Third-Party Platform Integrations</h2>
          <p className="text-sm text-zinc-300 leading-relaxed">
            Integrations with Meta (Facebook) Lead Ads, Plivo Cloud Voice, Google services, and AI transcription/itinerary providers are subject to each provider&apos;s own platform terms, API rate limits, and review policies. Travel Agent is not responsible for service interruptions or policy changes enforced by third-party providers.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-white">5. Data Ownership &amp; Privacy</h2>
          <p className="text-sm text-zinc-300 leading-relaxed">
            Your organization retains ownership of its customer contacts, enquiries, itineraries, and recordings. Our collection, protection, and deletion of personal and Meta Platform Data are governed by our{' '}
            <Link href="/privacy" className="text-indigo-400 hover:underline">
              Privacy Policy
            </Link>
            .
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-white">6. Service Availability</h2>
          <p className="text-sm text-zinc-300 leading-relaxed">
            We strive to keep the Platform and webhook ingestion endpoints highly available, but scheduled maintenance, upstream carrier outages, or third-party API disruptions may temporarily affect availability or background synchronization.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-white">7. Limitation of Liability</h2>
          <p className="text-sm text-zinc-300 leading-relaxed">
            To the maximum extent permitted by applicable law, Travel Agent and its operators are provided &ldquo;as is&rdquo; without implied warranties, and shall not be liable for indirect, incidental, consequential, or lost-profit damages arising out of your use of the Platform or third-party integrations.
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
          <Link href="/privacy" className="hover:text-zinc-300 transition">Privacy Policy</Link>
          <Link href="/terms" className="text-zinc-300 font-medium">Terms</Link>
          <Link href="/console" className="hover:text-zinc-300 transition">Console</Link>
        </div>
      </footer>
    </div>
  );
}
