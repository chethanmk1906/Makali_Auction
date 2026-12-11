# MPL Auction

Static web app for the MPL auction, teams, match table, and live scoring. Existing layout and auction workflows are retained; Supabase provides shared storage and authentication.

## Configure Supabase

1. In Supabase, open **SQL Editor** and run the complete `supabase-schema.sql` file. Re-run it after schema updates.
2. In **Authentication → Providers**, enable email/password sign-in.
3. In **Authentication → Users**, create these two users and mark them confirmed (use the dashboard's auto-confirm option), choosing a strong, new password for each:
   - Organizer: `mpl-auction-organizer@example.com`
   - Scorer: `mpl-auction-scorer@example.com`

   These are internal sign-in identifiers, not addresses to enter in the app or use as inboxes. Email delivery is not required.
4. The schema adds these two accounts to separate role allowlists. The organizer can manage auction data; the scorer can save match schedules and scores. The scorer cannot read full Aadhaar values or edit auction/player data.
5. `supabase-config.js` contains the project URL and public publishable key. These are browser configuration, not passwords. Never put a `service_role` key in this file or in GitHub.
6. On the Auction login screen, enter username `MPL_AUCTION` and the organizer account password. On Score & Schedule, enter username `MAKALI` and the scorer account password. Do not enter the internal email identifiers in the app.

The login usernames are mapped to Supabase Auth accounts; passwords are verified by Supabase and are not stored in the public page. The first organizer login imports that browser's existing local auction state only if the Supabase state is empty. Sign in from the browser that has the data you want to keep. Later, Supabase is the shared source of truth.

Public visitors can view shared auction information and submit players. Public state reads expose only the last four Aadhaar digits; full Aadhaar values and auction/player edits are organizer-only, while scoring access is limited to match schedules and results. Player submissions use a validating database function and are immediately available to everyone.

## Deploy with GitHub Pages

1. Upload the project files, including `.github/workflows/pages.yml`, to the `main` branch of the public `Makali_Auction` repository.
2. In the repository, open **Settings → Pages** and select **GitHub Actions** as the build and deployment source.
3. Wait for the **Deploy MPL Auction** workflow to finish. The site URL is `https://chethanmk1906.github.io/Makali_Auction/`.
4. In Supabase **Authentication → URL Configuration**, set the site URL to that address and add it to the allowed redirect URLs.

The Supabase URL and publishable key are public browser configuration. Database safety depends on running `supabase-schema.sql` and keeping its access rules intact.
