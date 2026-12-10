import type { Metadata } from 'next';
import { Contact, LegalPage, OPERATOR } from '../../features/legal/legal-page';

export const metadata: Metadata = { title: 'Privacy policy' };

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy policy">
      <p>
        {OPERATOR.name} is a video studio: you write or describe a video, it makes the script,
        pictures, voice and music, and, when you approve the finished video, posts it to the social
        accounts you connect. This page explains what we keep, why, and how to remove it.
      </p>

      <h2>What we keep</h2>
      <ul>
        <li>Your account: email address and a hashed password.</li>
        <li>
          What you make: projects, prompts, scripts, sources, uploaded files, and the pictures,
          audio and videos made for you. These are stored privately and only you can open them.
        </li>
        <li>
          Connected social accounts (YouTube, Instagram, TikTok): the account&apos;s name and id,
          and the access tokens the platform gives us, stored encrypted.
        </li>
        <li>Records of posts: which video was sent where, when, and the platform&apos;s reply.</li>
        <li>Technical logs (for example errors and job timings), kept for up to 30 days.</li>
      </ul>

      <h2>How we use it</h2>
      <p>
        Only to run the studio for you: to make your videos, show them to you, and post them where
        and when you choose. Nothing is posted without your approval of that exact video. We do not
        sell your data, show ads, or use your content to train models.
      </p>

      <h2>Services we use</h2>
      <p>
        To make your videos, parts of a prompt or script may be sent to the AI providers the studio
        is set up with (for example Google Gemini, Cloudflare Workers AI or Microsoft Azure Speech),
        which process it to return a result. Files are stored with our storage provider. Posting
        sends your video and its text to the platform you chose.
      </p>

      <h2>YouTube, Google, Instagram and TikTok</h2>
      <p>
        When you connect YouTube, we use YouTube API Services to upload the videos you approve and
        to read your channel&apos;s name. By connecting you agree to the{' '}
        <a className="underline" href="https://www.youtube.com/t/terms">
          YouTube Terms of Service
        </a>
        , and Google&apos;s handling of your data is described in the{' '}
        <a className="underline" href="https://policies.google.com/privacy">
          Google Privacy Policy
        </a>
        . Our use of information received from Google APIs adheres to the Google API Services User
        Data Policy, including the Limited Use requirements. Instagram (Meta) and TikTok are used
        the same way: only to post what you approve and show which account it went to.
      </p>
      <p>
        You can disconnect an account at any time in the project&apos;s Channels settings; its
        tokens are deleted then. You can also remove our access from your Google account at{' '}
        <a className="underline" href="https://myaccount.google.com/permissions">
          myaccount.google.com/permissions
        </a>
        .
      </p>

      <h2 id="data-deletion">Deleting your data</h2>
      <p>
        Delete a video, project or file in the app and it is removed from storage. To delete your
        whole account and everything in it, write to <Contact /> from the email address on the
        account; we delete it within 30 days and confirm by email. Copies of videos already posted
        to a platform stay there until you delete them on that platform.
      </p>

      <h2>Children</h2>
      <p>
        The studio can make videos for children, but it is meant for adults who make them. It is not
        directed at children and we do not knowingly keep data about children.
      </p>

      <h2>Contact</h2>
      <p>
        Questions about this policy: <Contact />. If we change it, the date at the top changes too.
      </p>
    </LegalPage>
  );
}
