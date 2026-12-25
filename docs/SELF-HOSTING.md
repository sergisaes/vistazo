# Vistazo on your own server

For a company that wants its screenshots to stay on its own machines. You need three things:

| What | Why |
|---|---|
| A machine with Docker, and an HTTPS proxy in front | The app: one container, port 3000 |
| A disk for `/data` | Screenshots and attachments. Back it up |
| A Firestore database (Google Cloud project of the company) | Accounts, reviews and comments |

## Steps

1. Create a Firestore database in Native mode, in a project used only for this, with rules that deny everything
   (*production mode*): only the server talks to it.
2. Credentials, one of these:
   - On Google Cloud: give the machine's service account the *Cloud Datastore User* role and set
     `VISTAZO_GOOGLE_IDENTITY=1`. No key to keep. Remove the `secrets` parts of `compose.yaml`.
   - Anywhere else: save the key of a service account with that role as `service-account.json` next to `compose.yaml`
     (git ignores it).
3. Create `.env.production.local`:

   ```bash
   SESSION_SECRET=            # openssl rand -hex 32
   VISTAZO_ENCRYPTION_KEY=    # openssl rand -hex 32
   VISTAZO_PUBLIC_URL=https://vistazo.your-company.com
   VISTAZO_SIGNUP_DOMAINS=your-company.com
   FIREBASE_PROJECT_ID=your-project
   ```
4. `docker compose up -d --build`, and point the proxy at `127.0.0.1:3000`.
5. Open it, create your account and your app, and a key for the agent in Settings.

## Before real data goes in

- Keep it inside the VPN or behind your single sign-on: emails are not verified and there is no rate limit on login.
- Guest links open without an account. If people outside must not get in, the proxy is what stops them.
- Back up `/data` and Firestore together: one without the other shows broken images.

## Next to GitHub

- The address of a pull request with your host opens its review: `https://vistazo.your-company.com/<owner>/<repo>/pull/12`.
- The browser extension (`integrations/browser-extension`) shows it on the pull request itself.
- `vistazo sync` on a schedule keeps every open pull request up to date.
