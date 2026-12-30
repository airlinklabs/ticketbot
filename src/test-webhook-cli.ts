import "dotenv/config";
import {
  parseTestWebhookArgs,
  sendTestWebhookNotification,
  TEST_WEBHOOK_USAGE,
} from "./test-webhook.js";

function printJson(value: unknown): void {
  console.log(JSON.stringify(value, null, 2));
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) {
    console.log(TEST_WEBHOOK_USAGE);
    return;
  }

  const request = parseTestWebhookArgs(args);
  console.log(`[webhook-test] Endpoint: ${request.endpoint}`);
  console.log(`[webhook-test] Payload:`);
  printJson(request.payload);

  if (request.dryRun) {
    console.log("[webhook-test] Dry run; request not sent.");
    return;
  }

  const response = await sendTestWebhookNotification(request);
  if (!response.ok) {
    console.error(`[webhook-test] Request failed with HTTP ${response.status}.`);
    if (response.status === 401) {
      console.error(
        `[webhook-test] Sent a bearer token of length ${request.secret.length}. ` +
          "Check that WEBHOOK_SECRET matches the bot host exactly (no surrounding quotes) " +
          "and that any reverse proxy forwards the Authorization header.",
      );
    }
    printJson(response.body);
    process.exitCode = 1;
    return;
  }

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
