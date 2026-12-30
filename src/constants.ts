export const CustomIds = {
  OpenButton: "ticket:open",
  OpenModal: "ticket:open-modal",
  ClaimButton: "ticket:claim",
  CloseButton: "ticket:close",
  CloseModal: "ticket:close-modal",
} as const;

export const InputIds = {
  Subject: "subject",
  Details: "details",
  CloseReason: "reason",
} as const;

export const Colors = {
  Brand: 0x5865f2,
  Success: 0x57f287,
  Warning: 0xfee75c,
  Danger: 0xed4245,
  Neutral: 0x99aab5,
} as const;

export const Limits = {
  Subject: 100,
  Details: 1000,
  CloseReason: 500,
  TranscriptMessages: 5000,
} as const;

export const CLOSE_DELETE_DELAY_MS = 5000;

export const WEBHOOK_PATH = "/webhooks/tickets";
export const DEFAULT_WEBHOOK_PORT = 3001;
