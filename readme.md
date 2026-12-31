# Sādhana tracker

A Google or email/password sādhana tracker with a separate planner for each verified email address. It includes a daily log, adjustable scoring, weekly goals, and period-based analysis. The top-right **Edit** button controls the page copy, colors, layout, and every practice field. It supports checkboxes, numbers, text, long text, dropdowns, multiple checkboxes/selections, dates, and times. Each field can have its own unit, daily or weekly cadence, goal, scoring rule, icon, and color.

## Run locally (no Vercel)

1. Install Node.js 20.19 or newer.
2. In a terminal, change to this project folder and run `npm install` once.
3. Run `npm start`.
4. Open [http://127.0.0.1:8767](http://127.0.0.1:8767) in your browser. Keep the terminal open while using the tracker; press `Ctrl+C` there to stop it.

Local mode connects to `mongodb://localhost:27017/iskcon_local`. Make sure MongoDB is running before `npm start`; the local server listens only on this computer. Google sign-in requires a web OAuth client ID:

1. In Google Cloud Console, configure the OAuth consent screen for an **External** audience. Publish the app to production if you want any Google account to sign in; while in testing, only listed test users can use it.
2. Create an OAuth client ID of type **Web application**. Add `http://127.0.0.1:8767` and `http://localhost:8767` as authorized JavaScript origins. Add your deployed HTTPS origin there when you deploy. This sign-in uses Google Identity Services and does not need redirect URIs or a client secret.
3. Copy `.env.example` to `.env`, enter the web client ID as `GOOGLE_CLIENT_ID`, and set `SESSION_SECRET` to a random secret of at least 32 characters. For example, generate one with `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`.
4. Configure the SMTP host, port, username, password/app password, and verified sender address in `.env`. For Gmail, use `smtp.gmail.com`, port `465` with `SMTP_SECURE=true` or port `587` with `SMTP_SECURE=false`, and a Google App Password (not your regular Gmail password).
5. Run `npm start` and open [http://127.0.0.1:8767](http://127.0.0.1:8767).

Every verified email gets one planner in the `user_tracker_settings` and `user_daily_entries` collections. Google sign-in uses Google's verified email; email/password registration sends a one-time verification link before that account can be used. Signing in with Google using the same verified email attaches Google sign-in to that account, and the account's **Set password** button lets a Google user add email/password sign-in. Passwords must be at least 8 characters and are stored as salted scrypt hashes. New accounts start with the default planner. The earlier shared planner data and `data/state.json` are left untouched and unassigned. Back up an account from the **Edit → Backup** tab.

To use a different local MongoDB connection, set `MONGODB_URI` in `.env`. An optional `MONGODB_DB` overrides the database name in the URI.

## Vercel deployment

The project is ready for Vercel's Git integration. The root `index.html` and `assets/` are static files, and Vercel automatically deploys the handlers in `api/` as serverless functions. No custom `vercel.json` or build step is needed.

1. In the existing Vercel project, set **Root Directory** to the project folder containing `package.json`, `index.html`, and `api/`.
2. Use **Other** as the Framework Preset. Leave the Build Command and Output Directory at their defaults; do not use `npm start` as a build command. `npm start` is only for the local server.
3. Add the environment variables below in **Settings → Environment Variables**. Use **Production** for the live site; configure **Preview** separately if you want preview deployments, preferably with a separate MongoDB database.
4. Add the deployed `https://...vercel.app` origin, and any custom domain origin, to the Google OAuth client's **Authorized JavaScript origins**. Do not add a path, redirect URI, or Google client secret; this app uses Google Identity Services with a server-verified web client ID.
5. Redeploy after adding or changing environment variables. Do not use the local `.env.example` MongoDB URI in Vercel; `localhost` there would refer to the serverless function, not your computer.

### Environment variables

Required for the app, Google sign-in, and MongoDB persistence:

| Variable | Value |
| --- | --- |
| `MONGODB_URI` | Production MongoDB connection string, such as a MongoDB Atlas `mongodb+srv://...` URI. Keep its credentials private. |
| `GOOGLE_CLIENT_ID` | OAuth **Web application** client ID. This is public configuration, but the server also uses it to verify Google ID tokens. |
| `SESSION_SECRET` | A random secret of at least 32 characters. Generate a new value for production; do not reuse a public example. |

Required only if users should register or verify accounts with email/password:

| Variable | Value |
| --- | --- |
| `SMTP_HOST` | Your SMTP provider's host, for example `smtp.gmail.com`. |
| `SMTP_PORT` | Usually `465` for implicit TLS or `587` for STARTTLS. |
| `SMTP_SECURE` | `true` for port `465`; `false` for port `587`. |
| `SMTP_USER` | SMTP account username. |
| `SMTP_PASSWORD` | SMTP password or provider app password. |
| `SMTP_FROM` | Optional verified sender, for example `Sādhana Planner <you@example.com>`. If omitted, the app uses `SMTP_USER`. |

Optional:

| Variable | Value |
| --- | --- |
| `MONGODB_DB` | Database name override. Normally leave unset and use the database name in `MONGODB_URI`; if the URI has no database name, the app uses `sadhana`. |

If SMTP is not configured, Google sign-in still works, but email/password registration and verification email cannot be used. Keep the MongoDB URI, session secret, and SMTP credentials only in Vercel's server environment settings; never commit them to Git. In MongoDB Atlas, configure network access so Vercel functions can reach the cluster, and use a database user with only the permissions this app needs.

Google ID tokens are verified on the server, including their audience, verified email, and one-time nonce. Password registration requires email verification; verification links expire after 30 minutes. Passwords are stored as salted scrypt hashes, and a signed, HTTP-only session cookie protects the API. If the Google consent screen is still in testing, add each permitted account as a test user; publish the consent screen to allow general access.

## Using the Edit button

- **Page & look:** customize page headings and copy, submission points, accent color, Temple / Black / Sādhu theme, activity spacing, and goal-chart layout. Photo credits and license links appear with the Radha-Kṛṣṇa and Śrīla Prabhupāda photos.
- **Fields & scoring:** add, rename, reorder, change the input type and cadence, configure the unit/goal/points/scoring rule, and delete fields. Deleting a field hides it from active logs and reports; its historical values remain stored.
- **Backup:** download a JSON copy of settings and entries, or restore a previous backup. Restore replaces the current data.

Field types are checkbox, number, short text, long text, dropdown, multiple checkboxes/selections, date, and time. Numeric scoring can award points per unit, at a target, or below a limit; other inputs can award completion points.

## Default card scoring

- Full MP: six checkboxes at 3 points each.
- Bhajans/śloka: 10 minutes for 5 points.
- Japa before 10 am: checked for 15 points.
- Brahmacārī class: 4 hours per week at 10 points per hour.
- Pāṭhan: 6 hours per week at 20 points per hour.
- Śravaṇam (SM and SP): 90 minutes per week for 30 points each.
- Saṅkīrtan/book distribution: 50 points for going any day that week.
- Daily commitments: bedtime, wake-up, rest, physical sevā, and same-day entry credit.
- Weekly card submitted by Tuesday end of day: 44 points.

The defaults total 1,000 points per full week. Editing goals or points recalculates the available points and analysis automatically.
