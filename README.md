# MPL Auction

Static web app for the MPL auction, teams, match table, and live scoring. Existing layout and auction workflows are retained; Supabase provides shared storage and authentication.

## Configure Supabase

1. In Supabase, open **SQL Editor** and run the complete `supabase-schema.sql` file. Re-run it after schema updates.
2. In **Authentication → Providers**, enable email/password sign-in.
3. In **Authentication → Users**, create the organizer account with an email and password. Do not share the password or add it to this repository.
4. Add the account email to the organizer allowlist:

   ```sql
   insert into public.auction_organizers (email)
   values (lower('organizer@example.com'))
   on conflict (email) do nothing;
   ```

5. `supabase-config.js` contains the project URL and public publishable key. These are browser configuration, not passwords. Never put a `service_role` key in this file or in GitHub.
6. On the Auction or Score & Schedule login screen, enter the full Supabase email in the existing user-name field and the account password. This allowlisted account enables both organizer and scoring controls.

The first approved organizer login imports that browser's existing local auction state only if the Supabase state is empty. Sign in from the browser that has the data you want to keep. Later, Supabase is the shared source of truth.

Public visitors can view shared auction information and submit players. Public state reads expose only the last four Aadhaar digits; full Aadhaar values and organizer writes require the allowlisted account. Player submissions use a validating database function and are immediately available to everyone.

## Deploy with GitHub Pages

1. Upload the project files, including `.github/workflows/pages.yml`, to the `main` branch of the public `Makali_Auction` repository.
2. In the repository, open **Settings → Pages** and select **GitHub Actions** as the build and deployment source.
3. Wait for the **Deploy MPL Auction** workflow to finish. The site URL is `https://chethanmk1906.github.io/Makali_Auction/`.
4. In Supabase **Authentication → URL Configuration**, set the site URL to that address and add it to the allowed redirect URLs.

The Supabase URL and publishable key are public browser configuration. Database safety depends on running `supabase-schema.sql` and keeping its access rules intact.
