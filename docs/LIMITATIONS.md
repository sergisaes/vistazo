# Limitations and next steps

## Not included or limited (said plainly)
- **No email**: no password recovery and no email invitations. To add a member, they need an account (you add them by
  email in Settings). Guest links are copied and sent by hand.
- **Open sign-up** by default: anyone can create an account, but they only see projects where they are a member. Set
  `VISTAZO_SIGNUP_DOMAINS` to keep it to your company's email domains. Emails are not verified, so it stops strangers by
  mistake, not someone who types an address that is not theirs: put it behind your VPN or SSO proxy as well.
- **No rate limiting** on login, sign-up or links. Needed before exposing it with real data (Vercel Firewall or a
  counter in Firestore).
- **Verdicts**: written in a transaction. Comments saved before the redesign are not cleaned of invisible characters
  when saved, but they are when the prompt is generated.
- **Files and guests**: a guest of one review could open an attachment from another review of the same app only if they
  know its path (16 random characters). Closing this fully needs the review in the blob path.
- **Editing a published version**: versions are not edited; you fix things by publishing another one ("Start from vN"
  in the form copies flows and attachments so you can reorder, remove or add). That way history is never rewritten.
- **Commenting live on a native app**: would need emulator streaming. Current path: QR/deep link + screenshots.
- **Visual diff**: rows are aligned, so vertical shifts are tolerated when both screenshots have the same width.
  Horizontal shifts, a centred layout over a fixed background, or different widths fall back to a low-resolution
  comparison that marks everything that moved. Next: run it in a worker.
- **GitHub**: a personal fine-grained token per app, not a GitHub App (no install flow, no webhooks from GitHub). A
  merged PR does not close the review on its own yet. GitLab and Bitbucket: only the link.
- **"Before this review"**: built from closed reviews with the same flow and step keys. Keys that change between
  reviews have no "before".
- **Behaviour test** (`scripts/redteam-feedback.ts`): written, not run (needs an API key and costs money).
- **`vistazo pr` and `sync`** read GitHub with your own `gh` session, on your machine. Which screens a change touches comes
  from following imports in TypeScript and JavaScript: navigation by name and values that change at run time are not seen.
- **Browser extension**: Chrome and Edge, loaded by hand (not in the store).
- **CLI**: used from the repo (`node cli/bin/vistazo.mjs`); not published on npm.
- **Retention**: blobs do not expire. Add `ttlDays` or per-project cleanup.
- **Protected deployments**: reviewing protected Vercel previews would need a bypass token per project (not
  implemented, on purpose).

## Suggested next iteration
1. Rate limiting and email verification.
2. A GitHub App instead of a token: install flow and closing the review when the PR is merged.
3. Email notifications and @mentions (chat webhooks exist).
4. Video comparison by keyframes; diff in a worker.
