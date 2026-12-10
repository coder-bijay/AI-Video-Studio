import type { Metadata } from 'next';
import Link from 'next/link';
import { Contact, LegalPage, OPERATOR } from '../../features/legal/legal-page';

export const metadata: Metadata = { title: 'Terms of service' };

export default function TermsPage() {
  return (
    <LegalPage title="Terms of service">
      <p>These terms apply when you use {OPERATOR.name}. By signing in you agree to them.</p>

      <h2>Your content</h2>
      <p>
        What you upload and what the studio makes for you belongs to you. You give us only the
        permission needed to store it, process it and post it where you choose. You are responsible
        for having the rights to what you upload and for what you post.
      </p>

      <h2>Original assets</h2>
      <p>
        Pictures, voices and music are made new for each project. Do not use the studio to copy
        other people&apos;s videos, characters, music or brands, or to make content that is illegal,
        misleading, hateful or harmful to children.
      </p>

      <h2>Facts and review</h2>
      <p>
        The studio can research and check facts, but AI makes mistakes. Watch every video before you
        approve it: nothing is posted until you approve that exact version.
      </p>

      <h2>Social platforms</h2>
      <p>
        Posting to YouTube, Instagram or TikTok is also subject to each platform&apos;s own terms,
        including the{' '}
        <a className="underline" href="https://www.youtube.com/t/terms">
          YouTube Terms of Service
        </a>
        . You can disconnect an account at any time.
      </p>

      <h2>Availability</h2>
      <p>
        The studio is provided as it is, without guarantees. We may change or stop parts of it, and
        we may suspend accounts that break these terms. To the extent the law allows, we are not
        liable for indirect losses or for lost posts, views or income.
      </p>

      <h2>Privacy</h2>
      <p>
        How we handle your data is in the{' '}
        <Link className="underline" href="/privacy">
          privacy policy
        </Link>
        .
      </p>

      <h2>Contact</h2>
      <p>
        Questions: <Contact />.
      </p>
    </LegalPage>
  );
}
