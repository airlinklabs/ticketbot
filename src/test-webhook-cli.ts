/**
 * Command-line wrapper for sending test webhook notifications.
 *
 * Usage: `npm run webhook-test -- [options]`. The heavy lifting (argument
 * parsing, payload building, HTTP request) lives in `test-webhook.ts` so it can
 * be unit tested; this file only handles console output and exit codes.
 */
import "dotenv/config";
import {
  parseTestWebhookArgs,
  sendTestWebhookNotification,
  TEST_WEBHOOK_USAGE,
} from "./test-webhook.js";

/** Pretty-prints JSON in a readable 2-space indented form. */
function printJson(value: unknown): void {
  console.log(JSON.stringify(value, null, 2));
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);

  // `--help` / `-h` short-circuits before parsing so it works with no config.
  if (args.includes("--help") || args.includes("-h")) {
    console.log(TEST_WEBHOOK_USAGE);
    return;
  }

  // Parse CLI flags and derive the endpoint from env/options.
  const request = parseTestWebhookArgs(args);
  console.log(`[webhook-test] Endpoint: ${request.endpoint}`);
  console.log(`[webhook-test] Payload:`);
  printJson(request.payload);

  // Dry runs are useful for verifying the payload/endpoint without creating a ticket.
  if (request.dryRun) {
    console.log("[webhook-test] Dry run; request not sent.");
    return;
  }

  // Send the POST and handle non-2xx responses as failures.
  const response = await sendTestWebhookNotification(request);
  if (!response.ok) {
    console.error(`[webhook-test] Request failed with HTTP ${response.status}.`);
    printJson(response.body);
    process.exitCode = 1;
    return;
  }

  // Pull ticket details out of the normal `{ ticket, duplicate }` response shape.
  const ticket =
    response.body && typeof response.body === "object" ? response.body["ticket"] : undefined;
  const duplicate =
    response.body && typeof response.body === "object" ? response.body["duplicate"] : undefined;

  if (ticket && typeof ticket === "object") {
    const record = ticket as Record<string, unknown>;
    console.log(
      `[webhook-test] HTTP ${response.status}${duplicate ? " (duplicate externalId)" : ""}: ` +
        `ticket #${String(record["number"])} in channel ${String(record["channelId"])} ` +
        `(guild ${String(record["guildId"])}, status ${String(record["status"])}).`,
    );
  } else {
    // Unexpected but successful response; show it verbatim for debugging.
    console.log(`[webhook-test] HTTP ${response.status}.`);
    printJson(response.body);
  }
}

main().catch((error: unknown) => {
  if (error instanceof Error) {
    console.error(`[webhook-test] ${error.message}`);
  } else {
    console.error("[webhook-test] Failed:", error);
  }
  console.error("\nRun `npm run webhook-test -- --help` for usage.");
  process.exitCode = 1;
});
