# Support Ticket Bot

A complete Discord ticket system written in TypeScript with [discord.js](https://discord.js.org/).

Members open private tickets from a panel; staff claim, discuss, and close them. Closing a ticket saves an HTML transcript, posts it to a log channel, and removes the ticket channel.

## Features

- **One-click ticket panel** with a customizable title and description
- **Multiple ticket types** with distinct embeds: regular support tickets and radar security alerts
- **Private ticket channels** with permission overwrites for the owner, staff role, and bot
- **Optional intake form** (subject + details) shown in a Discord modal
- **Claim / unclaim** buttons so staff know who is handling a ticket
- **Close confirmation form** with an optional reason
- **HTML transcripts** with escaped content, embeds, attachments, and message metadata
- **Transcript log channel** delivery plus a local copy on the bot host as a fallback
- **Slash commands** for configuration, claiming, closing, adding/removing members, reassigning owners, renaming, and statistics
- **Custom slash commands** auto-discovered from modules under `src/commands/`
- **Per-user ticket limits**, sequential ticket numbers, and automatic cleanup of deleted channels
- **SQLite persistence** through Drizzle ORM with automatic schema migrations
- **No privileged intents** required

## How It Works

1. An administrator runs `/ticket config` and then `/ticket panel`.
2. A member clicks **Open Ticket**, fills in a subject and optional details.
3. The bot creates a private channel named like `ticket-0001-username`, pings the member and staff role, and posts the ticket controls.
4. Staff click **Claim** to take ownership, or **Unclaim** to release it.
5. The owner or staff click **Close Ticket** (or run `/ticket close`), optionally add a reason, and confirm.
6. The bot:
   - saves an HTML transcript to the log channel and to `data/transcripts/`
   - marks the ticket closed and updates the controls
   - sends a closing notice in the channel
   - deletes the channel about 5 seconds later (if it has **Manage Channels**)
7. The member can open a new ticket.

## Prerequisites

- Node.js 20 or newer
- A Discord application and bot token
- A Discord server where you can invite the bot

## Setup

### 1. Create and invite the bot

1. Go to the [Discord Developer Portal](https://discord.com/developers/applications) and create an application.
2. Open **Bot**, then reset/copy the bot token. No privileged gateway intents need to be enabled.
3. Invite the bot with this URL (replace `YOUR_CLIENT_ID`):

```text
https://discord.com/oauth2/authorize?client_id=YOUR_CLIENT_ID&permissions=268561488&integration_type=0&scope=bot%20applications.commands
```

The permission integer includes:

| Permission | Why it is needed |
| --- | --- |
| View Channels | See channels and tickets |
| Manage Channels | Create, rename, and delete ticket channels |
| Manage Roles | Apply permission overwrites on ticket channels |
| Send Messages | Post panels, ticket controls, and closing notices |
| Embed Links | Post embeds |
| Attach Files | Upload transcripts to the log channel |
| Read Message History | Build transcripts |
| Add Reactions | Optional; included in the recommended invite |
| Manage Messages | Optional; included in the recommended invite |

### 2. Install and configure

```bash
npm install
cp .env.example .env
```

Edit `.env`:

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `DISCORD_TOKEN` | Yes | — | Bot token from the Developer Portal |
| `DATABASE_PATH` | No | `./data/tickets.sqlite` | SQLite database file used by Drizzle ORM for tickets, configuration, and counters |
| `GUILD_ID` | No | — | Register commands instantly in this server in addition to global registration. Leave empty to register globally only (which can take up to an hour to appear). |
| `DATA_DIR` | No | `./data` | Directory for local transcript backups |
| `AUTO_DEPLOY_COMMANDS` | No | `true` | Clear existing slash commands and register all commands (built-in and custom) in guild and global scopes on startup |
| `WEBHOOK_HOST` | No | `0.0.0.0` | Host address for the webhook HTTP server |
| `WEBHOOK_PORT` | No | `3001` | Port for the webhook HTTP server |
| `WEBHOOK_OWNER_ID` | No | — | Discord user ID used as the ticket owner for webhook payloads without a `userId` (such as scan findings). Defaults to the server owner. |

### 3. Database

Ticket data is stored in a local SQLite database (`data/tickets.sqlite` by default). No database server is required — the parent directory and database file are created automatically.

Database tables are created or updated automatically by Drizzle migrations when the bot starts. You can also apply them manually:

```bash
npm run db-migrate
```

To move an existing `data/tickets.json` into SQLite (guild configs, tickets, and counters):

```bash
npm run import-json
# or pass a specific file:
# npm run import-json -- ./path/to/tickets.json
```

The import is safe to re-run: existing rows are left untouched, and ticket-number counters are only raised, never reset. This means it can run on every startup without overwriting newer ticket state or reusing an already-allocated ticket number.

If you change `src/schema.ts`, generate a new SQL migration in `drizzle/` with `npm run db-generate`.

### 4. Run the bot

Development (auto-restarts on file changes):

```bash
npm run dev
```

Production:

```bash
npm run build
npm start
```

On startup the bot logs in, clears existing global and guild slash commands, and registers `/ticket` plus any custom commands both globally and instantly in `GUILD_ID` when set (unless automatic deployment is disabled).
It also starts an HTTP receiver at `POST /webhooks/tickets`.
The receiver has no built-in authentication, so restrict access with your host's firewall, private network, or reverse proxy if it is publicly reachable. Use HTTPS when sending notifications over the internet.

### Creating tickets from external events

`POST /webhooks/tickets` accepts two JSON formats and creates a private ticket for each request. Webhook-created tickets bypass the per-member open-ticket limit. No authentication header is required.

#### Scan finding notifications (radar)

The receiver accepts finding notifications directly:

```bash
curl -X POST http://localhost:3001/webhooks/tickets \
  -H "Content-Type: application/json" \
  -d '{
    "kind": "scan.finding",
    "severity": "critical",
    "title": "Suspicious files on Test-evoker",
    "body": "1 findings. Highest severity: critical.",
    "params": {
      "server": "Test-evoker",
      "count": 1,
      "severity": "critical"
    },
    "url": "https://free.hyper-krank.eu/admin/radar"
  }'
```

This creates a **Security Alert** ticket whose subject comes from `title`, whose dedicated red/severity-colored embed displays the severity, server, finding count, body, and radar link, and whose details include the same fields for the transcript. Webhook tickets are marked **Opened automatically** and do not mention or ping the ticket owner; only the staff role is pinged. Because this payload has no Discord IDs, the ticket is created in `GUILD_ID` (or the bot's only server) and is owned by `WEBHOOK_OWNER_ID`, falling back to the Discord server owner. If you include a top-level `guildId`, `userId`, or `externalId` on the payload, those override the defaults; `externalId` (or `id`) makes retries idempotent.

#### Triggering a test notification

With the bot running, send a test `scan.finding` notification in the same format:

```bash
npm run webhook-test
```

The script reads `WEBHOOK_HOST` and `WEBHOOK_PORT` from `.env` and posts to `/webhooks/tickets`, then prints the created ticket or the error response. Options:

```bash
# Customize the finding fields
npm run webhook-test -- --severity critical --server "Test-evoker" --count 3

# Override the title, body, radar URL, owner, or server
npm run webhook-test -- --title "Custom alert" --details "Details here" --url "https://panel.example/radar" \
  --guild-id 123456789012345678 --user-id 234567890123456789

# Reuse an external id to test duplicate handling
npm run webhook-test -- --external-id test-run-1

# Print the request without sending it, or show all options
npm run webhook-test -- --dry-run
npm run webhook-test -- --help
```

#### Generic ticket events

You can also send a Discord server ID, member ID, and subject directly. The optional `externalId` makes retries idempotent, and the optional `type` selects the ticket type and embed: `regular` (default) or `security`.

```bash
curl -X POST http://localhost:3001/webhooks/tickets \
  -H "Content-Type: application/json" \
  -d '{
    "guildId": "123456789012345678",
    "userId": "234567890123456789",
    "subject": "Automated alert",
    "details": "An event needs support attention.",
    "type": "security",
    "externalId": "alert-abc123"
  }'
```

The configured Discord bot must be in the target server, any explicit user must be a member of it, and `/ticket config` must have been completed. A successful response (`201`) includes the created ticket's ID, number, and channel ID; a duplicate `externalId` returns `200` with `duplicate: true`.

To clear existing slash commands and re-register `/ticket` plus custom commands in guild and global scopes separately without starting the bot:

```bash
npm run deploy        # via tsx (development)
npm run deploy-dist   # via built dist/ (run npm run build first)
```

## First-Time Server Setup

Run these commands in your server as an administrator:

```text
/ticket config staff_role:@Support category:#Tickets log_channel:#ticket-logs max_open:1
```

Only `staff_role` is required. Leave out `category` to create tickets at the server root, or leave out `log_channel` to keep transcripts only on the bot host.

Then post the panel in your chosen channel:

```text
/ticket panel channel:#open-a-ticket title:Need help? description:Click the button below to open a private ticket.
```

`channel`, `title`, and `description` are all optional; the panel is posted in the current channel by default.

> **Updating configuration:** Omitted options keep their existing values. Use `clear_category:true` to create future tickets at the server root, or `clear_log:true` to stop posting transcripts to a log channel.

## Commands

All commands live under `/ticket`.

| Command | Who can use it | Description |
| --- | --- | --- |
| `/ticket open user subject [details] [type]` | Staff | Open a ticket on behalf of another member, who becomes the ticket owner; `type` is `Regular Ticket` (default) or `Security Alert` |
| `/ticket panel [channel] [title] [description]` | Manage Server | Post the ticket panel with an **Open Ticket** button |
| `/ticket config staff_role [category] [log_channel] [max_open] [clear_category] [clear_log]` | Manage Server | Configure the ticket system |
| `/ticket close [reason]` | Ticket owner or staff | Close the ticket in the current channel |
| `/ticket claim` | Staff | Claim or unclaim the current ticket (also available as a button) |
| `/ticket add user` | Staff | Give another member access to the ticket |
| `/ticket remove user` | Staff | Remove an added member's access |
| `/ticket reassign user` | Staff | Transfer ownership of the current ticket to another member and update its channel permissions and ticket message |
| `/ticket rename [name]` | Ticket owner or staff | Rename the ticket channel; omit `name` (or use the Rename Ticket button) to open a rename form |
| `/ticket stats` | Staff or Manage Server | Show open, claimed, unclaimed, closed, and total counts |

### Who counts as staff?

A member is treated as staff if they have any of:

- the configured **staff role**
- the **Manage Channels** permission
- the **Manage Server** permission or **Administrator**

Server managers/administrators can always run administrative commands. Ticket owners can close and rename their own ticket but cannot claim it, add members, or remove members.

Staff can open a ticket for another member with `/ticket open user:@member subject:"..." details:"..."`. The target member becomes the ticket owner (and is notified in the new channel), the member who ran the command gets access to the ticket, and the target member's open-ticket limit still applies. The ticket shows who opened it on their behalf.

### Reassigning tickets

Run `/ticket reassign user:@member` inside an open ticket channel to transfer ownership to another member. This also fixes older tickets that were opened on behalf of someone else before the on-behalf flow or reassign command existed:

- The new owner is granted access to the ticket channel and the ticket message is refreshed.
- The previous owner's explicit channel access is removed so they no longer see the ticket, unless they are still staff (through the staff role or staff permissions), in which case they keep access to continue helping.
- Existing opener metadata is preserved. If an older ticket has no opener recorded, the previous owner is recorded as the opener on behalf and shown in the ticket embed.
- Only support staff can reassign tickets, and reassignment is rejected for closed tickets, bots, and when the target already owns the ticket.

### Adding custom commands

Built-in commands live under `src/commands/`. Any module placed anywhere under `src/commands/` (for example `src/commands/server/my-command.ts`) that exports a command as its default export or as a named `command` export is automatically discovered, registered, and routed by the bot. Files without a command export are ignored, so helper modules can live alongside commands.

```ts
// src/commands/server/ping.ts
import { MessageFlags, SlashCommandBuilder } from "discord.js";
import { defineCommand } from "../types.js";

export default defineCommand({
  data: new SlashCommandBuilder()
    .setName("ping")
    .setDescription("Check whether the bot is online"),
  async execute(interaction) {
    await interaction.reply({
      content: "Pong!",
      flags: MessageFlags.Ephemeral,
    });
  },
});
```

`defineCommand` is an optional identity helper that provides full type checking and autocomplete for `data` and `execute`. The second argument to `execute` is the shared `BotContext` with `store` and `service` for accessing ticket data. Custom commands are registered on startup alongside `/ticket`; after adding or changing one, run `npm run deploy` (or `npm run build && npm run deploy-dist`) to update Discord immediately without waiting for a bot restart. Duplicate command names fail loudly during discovery instead of overwriting one another, and the built-in `ticket` name is reserved.

The built-in `/ticket` command uses the same module system for its subcommands. Every module under `src/commands/tickets/` that exports a subcommand as a named `subcommand` export (created with `defineSubcommand`) is automatically composed into `/ticket` and routed without editing a central switch statement. The optional `order` field controls the subcommand's position; modules without one are sorted by name after ordered subcommands, and duplicate subcommand names fail loudly. Subcommand modules must use the named `subcommand` export rather than a default export so they are not registered as separate top-level commands.

```ts
// src/commands/tickets/example.ts
import { MessageFlags, SlashCommandSubcommandBuilder } from "discord.js";
import { defineSubcommand } from "../types.js";

export const subcommand = defineSubcommand({
  order: 110,
  data: new SlashCommandSubcommandBuilder()
    .setName("example")
    .setDescription("Example ticket subcommand"),
  async execute(interaction, context) {
    await interaction.reply({
      content: "Example!",
      flags: MessageFlags.Ephemeral,
    });
  },
});
```

The built-in `/server` command uses the same discovered-subcommand structure. Drop a module into `src/commands/server/` that exports a named `subcommand` using `defineSubcommand` and it is automatically composed into and routed by `/server`.

## Behaviour Details

### Channel names

New ticket channels are named `ticket-0001-username` using a sanitized ASCII version of the member's username. `/ticket rename` and the **Rename Ticket** button on the ticket message convert the supplied name into a lowercase Discord-friendly slug while preserving the `ticket-0001-<name>` format; if you include the existing `ticket-0001-` prefix it is not duplicated. Omitting `name` opens a modal form.

Older panels, modals, and ticket messages using the legacy `ticket:*` custom IDs continue to work. Ticket control messages are refreshed with the new IDs on startup, and legacy panel buttons migrate when clicked.

### Ticket limits

`max_open` controls how many open tickets one member may have at once (default `1`, maximum `10`). If a member reaches the limit, the bot replies with links to their open tickets. If a ticket channel was deleted outside the bot, the bot detects this and lets the member open a new ticket.

### Closing and transcripts

- Closing works even when no log channel is configured. A transcript is always written to `DATA_DIR/transcripts/` when possible.
- If a log channel is configured, the transcript is uploaded there with a summary embed. If delivery fails, the ticket still closes and the response notes that the local copy was kept.
- The channel is deleted after roughly 5 seconds if the bot has **Manage Channels**. If not, the ticket is still marked closed, the closing notice stays in the channel, and staff can delete it manually. The member can still open a new ticket.
- Transcripts include up to the newest 5,000 messages. Message content is HTML-escaped and unsafe URLs are never rendered as links.
- If the bot is offline when a ticket channel is deleted, startup reconciliation marks the missing ticket closed so members are not blocked.

### Data storage

Ticket data is stored in SQLite through [Drizzle ORM](https://orm.drizzle.team/):

- `guild_configs` — per-server staff role, category, log channel, and open-ticket limit
- `tickets` — ticket records, status, claim/close metadata, source, type (`regular`/`security`), type-specific metadata, and webhook idempotency key
- `guild_counters` — sequential ticket-number counters per server

Schema definitions live in `src/schema.ts` and SQL migrations in `drizzle/`. Migrations are applied automatically on startup; `npm run db-migrate` applies them without starting the bot.

```text
data/
├── tickets.sqlite        # SQLite database (configuration, tickets, counters)
└── transcripts/          # Local HTML transcript copies (fallback backup)
```

Back up `data/tickets.sqlite` (and any `-wal`/`-shm` sidecar files while the bot is running) if you want to preserve ticket history. Local transcript files remain in `DATA_DIR/transcripts/`.

## Project Structure

```text
src/
├── index.ts          # Startup, client events, graceful shutdown
├── deploy.ts         # Standalone slash command deployment script
├── deployer.ts       # Shared command registration logic
├── config.ts         # Environment configuration and validation
├── db.ts             # SQLite connection, Drizzle client, and migrator
├── schema.ts         # Drizzle table definitions
├── migrate.ts        # Standalone migration script
├── import-json.ts    # CLI entry point for legacy JSON import
├── import-legacy.ts  # Non-destructive legacy data import logic
├── test-webhook.ts   # Test notification payload builder and sender
├── test-webhook-cli.ts # CLI for sending test webhook notifications
├── commands/
│   ├── index.ts      # Auto-discovers/registers slash commands and routes them
│   ├── types.ts      # BotCommand interface and defineCommand helper
│   └── tickets/      # /ticket definition and one file per subcommand
├── buttons/          # Panel/ticket button builders and click handler
├── modals/           # Open/close/rename modal builders and submit handlers
├── embeds/           # One file per embed builder (regular and security tickets)
├── ticket-types.ts   # Ticket type guards and display labels
├── context.ts        # Shared interaction context and helpers
├── interactions.ts   # Interaction router and error response boundary
├── service.ts        # Ticket business logic (open, claim, close, permissions)
├── store.ts          # Drizzle-backed ticket store
├── transcript.ts     # Message fetching, HTML rendering, file naming
├── permissions.ts    # Admin/staff checks
├── channels.ts       # Channel type guards and lookups
├── utils.ts          # Slugs, ticket numbers, text truncation
├── constants.ts      # Custom IDs, colours, limits
├── errors.ts         # User-facing error type
├── types.ts          # Shared data types
└── ...
drizzle/              # Generated SQL migrations and Drizzle metadata
tests/                # Unit tests (node:test via tsx, stores use SQLite)
```

## Scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Run from TypeScript with auto-reload |
| `npm run build` | Compile to `dist/` |
| `npm start` | Run the compiled bot |
| `npm run deploy` | Clear commands and register `/ticket` plus custom commands in guild and global scopes using `tsx` |
| `npm run deploy-dist` | Clear commands and register `/ticket` plus custom commands in guild and global scopes using compiled output |
| `npm run typecheck` | Type-check without emitting |
| `npm test` | Run the unit test suite |
| `npm run db-generate` | Generate a new SQL migration from `src/schema.ts` |
| `npm run db-migrate` | Apply pending migrations to `DATABASE_PATH` |
| `npm run import-json` | Import legacy `data/tickets.json` into SQLite |
| `npm run webhook-test` | Send a sample `scan.finding` notification to the running bot |

## Troubleshooting

| Problem | Things to check |
| --- | --- |
| `/ticket` or a custom command does not appear | Set `GUILD_ID` for instant guild registration (commands are also registered globally), make sure the invite included the `applications.commands` scope, and check startup logs for deployment errors. Global commands can take up to an hour. If you added a custom command module, run `npm run deploy` and confirm it has a valid default or `command` export. |
| The bot cannot create ticket channels | Ensure its role has **Manage Channels** and **Manage Roles**, and that it can view the configured category and channel. |
| The ticket channel is not deleted after closing | The bot needs **Manage Channels** in that channel. If it is missing, the ticket is still closed and the channel is left in place. |
| Transcripts are not posted to the log channel | Confirm `log_channel` is set with `/ticket config`, the channel still exists, and the bot can **View Channels**, **Send Messages**, **Embed Links**, and **Attach Files** there. Local copies remain in `data/transcripts/`. |
| A member cannot open another ticket | They may already have an open ticket (linked in the error message), or `max_open` may be reached. Close existing tickets or raise `max_open` with `/ticket config`. |
| Startup fails with a database error | Make sure the directory for `DATABASE_PATH` is writable and the database file is not corrupt. Run `npm run db-migrate` to see migration errors directly. |
| Invalid token on startup | Copy the current bot token from the Developer Portal into `.env`, then restart. |
