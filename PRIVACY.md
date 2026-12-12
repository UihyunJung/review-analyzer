# Privacy Policy — Place Review Analyzer

**Last updated**: December 12, 2026

## Data Collection

The free tier works without an account. This extension collects the minimal data required for review analysis and the premium subscription service:

- **Installation ID**: A randomly generated UUID stored locally. Sent to our backend server to verify subscription status and track daily usage limits. This is not linked to any personal information unless you sign in (see below).
- **Google account (only if you sign in)**: Signing in is optional and is used to purchase or restore a Pro subscription. When you choose "Sign in with Google", Google sends our server your name, email address, profile picture and Google account ID. We **store** only:
  - your **email address** — to show which account is signed in, and
  - **one-way keyed hashes of your Google account ID** — to link your subscription, daily usage count and analysis history to your account, so they follow you after a reinstall or on another device. The original account ID cannot be recovered from these values.

  Your name and profile picture are not stored or used. We never receive your Google password and do not access any other Google data (contacts, Drive, Gmail, etc.).
- **Email address (versions before 0.4.0)**: Earlier versions let you restore a purchase by entering the email address used at checkout. It is used solely for purchase verification via Paddle.
- **Review text**: Temporarily transmitted to our backend server for AI analysis. Never stored on our servers.
- **Analysis results**: Place name, URL, and AI-generated summary stored in analysis history (up to 20 entries per device, or per account when signed in).
- **Usage count**: Daily analysis count used to apply the daily limit (per device for the free tier, per account for Pro).
- **Usage cookie**: To apply the daily limit, our API server stores a cookie (`pra_uid`) in your browser containing a random identifier (your first Installation ID). It is used only to count daily analyses and is not linked to any personal information. Because it is a browser cookie, it remains after the extension is removed, for up to 400 days; you can delete it at any time by clearing cookies for `place-review-api.uihyun-jung.workers.dev` in your browser settings.
- **IP address**: When the usage cookie is not available, your IP address is converted into a one-way keyed hash that changes every day and is used only to apply a per-network daily limit. The IP address itself is not stored.

## How Google Account Data Is Used

Information received from Google Sign-In is used only to provide the features described above (linking your subscription, usage count and history to your account, and showing the signed-in email). It is not used for advertising, not sold, and not shared with third parties other than the service providers listed below that store it on our behalf.

## Local Storage

The extension uses Chrome's `chrome.storage.local` API to save:
- Subscription status (cached locally for offline use)
- The email address of the signed-in Google account, if you signed in
- Daily usage count (cached)
- Language preference
- Last analysis result

This data is stored on your device and is not transmitted except as described above.

Separately, the usage cookie described above is stored by your browser for our API server's domain. While you are on the sign-in page, a short-lived cookie set by Google's sign-in library is used to protect the sign-in request.

## Third-Party Services

- **Google (Gemini API)**: AI processing of review text. Review text is sent for analysis and not stored. See [Google AI Terms of Service](https://ai.google.dev/terms).
- **Google (Sign in with Google)**: Authentication, only if you choose to sign in. See [Google Privacy Policy](https://policies.google.com/privacy).
- **Paddle** (paddle.com): Payment processing as Merchant of Record. When you purchase a subscription, Paddle handles all payment data (credit card, billing address) directly. We do not receive or store your payment details. See [Paddle's Privacy Policy](https://www.paddle.com/legal/privacy).
- **Supabase**: Database for usage tracking and analysis history. See [Supabase Privacy Policy](https://supabase.com/privacy).
- **Cloudflare Workers**: API hosting. See [Cloudflare Privacy Policy](https://www.cloudflare.com/privacypolicy/).
- **Backend Server** (paddle-extensions-backend.vercel.app, hosted on Vercel with an Upstash Redis database): Hosts the sign-in and checkout pages and communicates with Paddle to verify subscription status. It receives your Installation ID and, if you sign in, the Google account information described above. It stores your subscription status and, for signed-in installations, your email address and the hashed account identifiers. See [Vercel Privacy Policy](https://vercel.com/legal/privacy-policy).

This extension does not use any analytics, tracking, or advertising services.

## Data Retention and Deletion

- Analysis history: Up to 20 entries per device or account, oldest auto-deleted when exceeded.
- Usage cookie: Up to 400 days, renewed while you use the extension.
- Sign-in link: Kept until you sign out. **Signing out** in the extension popup deletes the link between that installation and your Google account, including the stored email address for that installation.
- Subscription record: Kept while the subscription exists so that it can be restored when you sign in again.
- Deletion on request: Email us from the address of your Google account and we will delete your stored email address, account-linked usage counts and analysis history. All data is removed promptly upon request.
- You can also revoke this extension's access at any time in your Google Account under "Third-party apps & services".

## Contact

If you have questions about this privacy policy, please contact: uihyun.jung@gmail.com
