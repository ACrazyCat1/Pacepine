# Pacepine

A self-hosted goal tracker with isolated workspaces and MCP tools. SQLite is built in. PostgreSQL, MySQL, MariaDB and Redis are optional.

## Storage options

Compose names the container `pacepine` and uses the `pacepine_goals` volume. Run one app instance per installation. Leave both URLs blank to keep SQLite and disable caching. The system administrator can see the selected database and Redis connection status at `/admin`.

Set `PACEPINE_DATABASE_URL` in a private `.env` file to use one dedicated database. Use a hostname reachable from the container, URL-encode credentials and grant the application table creation and read/write privileges. Example URLs are in `.env.example`. Workspace tables use separate prefixes. System accounts, provider configuration and workspace records all use the selected engine. Keep the original `/data/security.key` volume with your database backup. A failed SQL connection stops the app. The single SQL connection serializes statements, so use a nearby server.

SQL connections default to verified TLS. Only use `?sslmode=disable` on a trusted private network. For MySQL authentication requiring a pinned public key, mount the trusted server public key read-only and set `PACEPINE_MYSQL_PUBLIC_KEY` to its container path. For a private certificate authority, mount the CA and set `NODE_EXTRA_CA_CERTS` in the container environment.

Set `PACEPINE_REDIS_URL` to a private `rediss://` or `redis://` endpoint to cache dashboard and MCP goal lists. Redis holds goal content for up to 60 seconds. Protect access accordingly. Each workspace invalidates its cache on goal changes and restart. If Redis is unavailable the app reads directly from SQL. Accounts, sessions and MCP tokens stay out of Redis.

### Move an existing installation to an external SQL server

Back up the stopped volume first. Set the SQL URL to a fresh database, then run the following from the stack directory.

```sh
docker compose stop pacepine
docker compose build pacepine
docker compose run --rm pacepine node server/import.ts
docker compose up -d --wait
```

The import copies system data and all registered workspaces in one transaction. It refuses populated target tables and preserves SQLite. If the import fails, clear the SQL URL to restart on SQLite. After new writes on the remote server, the original SQLite files are an older snapshot. Back up the external database separately.

For integration testing, set both URLs to disposable services and run `node tests/storage.ts`. This writes test workspaces.

## Run with Docker Compose

```sh
docker compose up --build -d --wait
docker compose ps
```

Open [Pacepine](http://127.0.0.1:4180). The default Docker port is bound to loopback. On first launch, create the main workspace admin account and provision the separate system administrator as described below. Until setup is finished, anyone who can reach the app and supply the configured setup key, if any, can claim this account. Complete setup before opening access to others.

Use **Settings → Remove sample goals** to clear the examples, including edits to them. Your own goals are kept. For an empty first launch, set `SEED_DEMO=false` before initializing the database. Samples are only inserted once.

### Configuration

Edit `.env` beside [compose.yaml](compose.yaml). See [.env.example](.env.example). Apply settings with `docker compose up -d --wait`.

| Setting | Meaning |
| --- | --- |
| `TZ` | Workspace time zone for deadlines, daily pace, and displayed timestamps. Defaults to UTC when unset. |
| `PACEPINE_PORT` | Published port, default 4180. |
| `PACEPINE_PASSWORD` | First-admin setup key, optional for localhost. An existing workspace password serves as this key. After setup, only individual credentials work for browser login. |
| `PACEPINE_ORIGIN` | Exact external origin including scheme and nonstandard port, e.g. `https://goals.example.org`. Requires a setup key. |
| `PACEPINE_BIND` | Host address, default 127.0.0.1. External bindings require a setup key and origin. |
| `SEED_DEMO` | Set to false before first launch to skip the examples. |

For a reverse proxy on the same host, keep the loopback binding, configure the external origin and a strong setup key, terminate HTTPS at the proxy, and preserve the original Host header. Keep `.env` private. Keep the setup key configured for external deployments. It cannot reset a password or create a second first admin.

## Workspaces

The original workspace is available at [the home page](http://127.0.0.1:4180/) and [main](http://127.0.0.1:4180/w/main). Existing accounts, password hashes, goals, categories and agent credentials are preserved. Each new workspace starts empty. Separate groups can use the same username.

- [Create a workspace](http://127.0.0.1:4180/signup) with a name, a unique workspace ID and the credentials for its first workspace admin. Registration is open by default and can be closed in system administration.
- [Find a workspace](http://127.0.0.1:4180/login) using the ID, or visit `/w/your-team` directly. Members can copy their workspace link from Settings.
- Only a workspace admin can add more accounts to that workspace. Creating a workspace never grants access to any other group.
- **Members** can view, create, edit, complete, reopen, delete and export the goals within their workspace.
- **Workspace admins** also manage accounts, categories, sample data and the shared MCP token. They cannot disable or demote their own account.
- Open **Manage accounts → Add account** to choose a username and role. Usernames are case-insensitive and use 3–32 letters, digits, dots, underscores or hyphens. Start with a letter or digit.
- Share the generated temporary password privately. It is displayed once, expires in 24 hours, and must be replaced with a personal password of at least 8 characters with an uppercase letter, a lowercase letter, a number and a symbol before workspace access. Existing passwords remain valid until changed. Select the account and use **Reset password** to issue a replacement.
- Select an account to change its role or disable it. These operations revoke its browser sessions and leave goals intact. An enabled account can sign in again.
- Open your initials in the header to change your password or sign out. Passwords use salted scrypt hashes. Select **Remember me** on a private device to stay signed in for 30 days across browser and server restarts. Sign out to revoke that device. Unchecked sessions use a browser session cookie and expire after seven days or a server restart. Changing a password signs out other devices.

## System administration

A system admin is separate from a workspace admin. On a fresh installation run the following once on the Docker host. Keep the terminal output private.

```sh
docker compose exec pacepine node server/operator.ts init sysadmin
```

Use the temporary password at [System administration](http://127.0.0.1:4180/admin) within 24 hours and choose a personal password. If it expires, run `docker compose exec pacepine node server/operator.ts reset sysadmin`. The reset preserves any configured second factor.

System and workspace admins can rename their own account under **My account → Change username**. Confirm with your current password and second factor if enabled. Use the new username in future recovery commands in place of `sysadmin`.

From **System administration → Workspaces**, choose a workspace and select **Manage users**. Search by username, create accounts, change roles, disable access or issue a temporary password. Share it privately. It expires after 24 hours and the user must choose a new password at sign-in. Resetting a password signs out existing sessions and preserves MFA.

The system console shows workspace names, IDs and counts. It can change names, close or reopen public registration, disable and restore individual workspaces, and manage SSO configuration. Disabling a group revokes its sessions and blocks its API and MCP access. The system login does not grant access to workspace goals. There are no subscriptions or payments.

### Two-step verification

From your initials, open **My account → Sign-in & security → Set up authenticator**. Confirm your password, scan the QR code locally or type the setup key, then verify a six-digit code. Store the eight single-use recovery codes offline. A code used for enrollment cannot be reused at sign-in. Use a new code every 30 seconds. Both password and provider sign-ins require this check when enabled.

You can enter a recovery code instead of a time-based code. If you lose your phone, use a second unused recovery code and your current password to turn off the old factor before pairing a replacement. Password resets alone do not remove MFA.

### Single sign-on

Open **System administration → Sign-in providers**. Register a web application with each service you want to enable. Copy the exact redirect URI displayed in Pacepine, including the scheme and hostname. Use the same origin for your sign-in. For a remote deployment, configure HTTPS and `PACEPINE_ORIGIN` before registering the URLs.

| Provider | Configuration | Callback path |
| --- | --- | --- |
| [Google](https://developers.google.com/identity/openid-connect/openid-connect) | Web client ID and secret | `/api/oidc/google/callback` |
| [Microsoft](https://learn.microsoft.com/en-us/entra/identity-platform/v2-protocols-oidc) | Web client ID, secret and tenant ID or `common` | `/api/oidc/microsoft/callback` |
| [OpenAI / ChatGPT](https://developers.openai.com/siwc/website) | Approved client ID and registered token authentication method. Supply the secret for a confidential client. | `/api/oidc/openai/callback` |
| [Claude](https://platform.claude.com/docs/en/manage-claude/oauth-apps/sign-in-with-claude-setup) | Confidential sign-in app with client ID and client secret | `/api/oidc/claude/callback` |

Providers start disabled. After enabling one, each person signs in with their password and connects the provider under **My account → Sign-in & security**. The same process applies to system administrators. Linking is explicit and specific to an account in one workspace. It uses the verified issuer, subject and client ID. Matching an email never creates membership. Only identity scopes are requested and access or refresh tokens are not retained.

### Workspace admin recovery

If no other admin can reset your password, use the Docker host to issue a temporary password for your existing, enabled admin account. Replace `your-username` with its username. Append the workspace ID for a group other than main. This ends its browser sessions. Keep the terminal output private.

```sh
docker compose exec pacepine node server/recover.ts your-username
```

## Track goals

- Create a **measured goal** with a starting total, target and unit, or a **milestone goal** with equally weighted steps. Select the goal name or its progress bar for updates, forecast, history, and editing.
- In **Milestones**, choose **Add mini-goal** to group related steps. Drag a handle onto a row to reorder, or onto a group heading to append. Drag a mini-goal header handle onto another group to move the whole section with its milestones. Tap the handle for keyboard-friendly move buttons and a group selector. Changes in the detail view save immediately. Removing a group keeps its steps under Ungrouped. A group is checked when all its steps are done.
- The checkbox completes the entire goal and timestamps it. Reaching the numeric target or finishing all milestones also completes it. Reopening retains activity history.
- **Upcoming** covers today through 14 days from today. An unfinished goal becomes overdue at the next local midnight after its deadline. The bell lists overdue goals and deadlines within seven days.
- **Overall progress** averages all goal percentages. The change in percentage points compares the current set of goals with their progress seven days ago, using zero for missing history.
- **Goal pace** uses total progress divided by elapsed calendar days since the start, with a minimum of one day. The estimate rounds remaining work up to whole days at that average. It assumes steady progress. No estimate is shown until there is progress. A projected miss, or no progress after two days or by the deadline, flags a goal at risk. Goals without deadlines are unrated.
- The appearance switch follows the system initially. The browser remembers your theme and list or grid preference.

### Search

Press **Ctrl K** or **⌘ K** to search across all goals. Use the sliders button to build filters. Terms combine with AND. Quotes keep a phrase together, and a minus sign excludes a term. Text matches titles, notes, categories, and milestone names.

| Example | Finds |
| --- | --- |
| `"design system" -archive` | Exact phrase without the word archive |
| `category:"Long term" status:active` | Active goals in a named category |
| `status:upcoming pace:risk` | Upcoming goals at risk |
| `due:week -status:completed` | Unfinished goals due today or in the following six days |
| `after:2027-01-01 before:2027-02-01` | Deadlines strictly between two dates |
| `due:none` | Goals without a deadline |

Other values include `status:completed`, `status:overdue`, `pace:on-track`, `pace:unrated`, `pace:overdue`, `due:today`, `due:tomorrow` and `due:YYYY-MM-DD`.

## Connect an agent

As a workspace admin, open **MCP server** and copy the endpoint and bearer token. The MCP server identifies itself as `pacepine` with the display title **Pacepine**. Configure your MCP client for **Streamable HTTP** at `http://127.0.0.1:4180/mcp` with an `Authorization` header of `Bearer <token>`. Other workspaces use `/mcp/your-team` and their own bearer tokens. Use your HTTPS origin for remote clients. Store the token in the client's secret manager. The token grants workspace goal access independently of browser accounts. Disabling or demoting someone does not revoke a token they copied. Rotate it to invalidate it for every client, including after upgrading if it was shared previously.

| Tool | Purpose |
| --- | --- |
| `list_goals` | Get the workspace date, time zone, categories, goal IDs and forecasts. Optional `query` accepts the search syntax above. |
| `get_goal` | Retrieve the plan, history, milestone IDs and version. |
| `create_goal` | Plan a measured goal or milestone checklist. |
| `update_goal` | Edit fields, set absolute progress, toggle a step, mark complete or reopen. Include the latest `version` to catch conflicting edits. |

Example arguments to `create_goal` for a milestone plan

```json
{
  "title": "Publish a field guide",
  "categoryId": "personal",
  "due": "2027-06-30",
  "steps": [{"text": "Write a draft"}, {"text": "Review illustrations"}, {"text": "Publish"}]
}
```

For measured goals omit `steps` and provide `progress`, `target` and `unit`. For one milestone update pass `id`, `version`, `stepId` and `stepDone`. Supplying a new `steps` array replaces the entire checklist. Preserve IDs for steps you keep. The dashboard refreshes when focused and every 15 seconds while visible.

## Data and maintenance

The Docker volume `pacepine_goals` contains the main database, `system.sqlite`, a `workspaces` directory, and `security.key` for encrypted provider secrets and authenticator keys. Back up all of `/data` together. Losing the key prevents decryption. Keep backups private. `docker compose down` keeps it. **Adding `-v` deletes it.** Settings can export the goals and their history as JSON. For a full backup copy the stopped data directory into a fresh, private location.

```sh
docker compose stop pacepine
docker compose cp pacepine:/data ./pacepine-backup
docker compose start pacepine
```

## Local development

Use Node.js 24.12 or newer. Run `npm ci`, `npm run build`, then `npm start`. Set another `PORT` if Compose is running. Local data defaults to `./data`. Run `npm test` for storage, HTTP and MCP integration tests. After a build, `npm run test:ui` uses isolated temporary databases and headless Chrome. Set `CHROME_PATH` to a local Chromium executable or install Playwright Chromium with `npx playwright install chromium`.
