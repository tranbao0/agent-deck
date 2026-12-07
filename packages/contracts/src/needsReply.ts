import * as Schema from "effect/Schema";

import { MessageId, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const OrchestrationV2ThreadNeedsReplySource = Schema.Literals(["user", "agent"]);
export type OrchestrationV2ThreadNeedsReplySource =
  typeof OrchestrationV2ThreadNeedsReplySource.Type;

export const OrchestrationV2ThreadNeedsReply = Schema.Struct({
  flaggedAt: Schema.optional(Schema.NullOr(Schema.DateTimeUtc)),
  flagSource: Schema.optional(Schema.NullOr(OrchestrationV2ThreadNeedsReplySource)),
  flagNote: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  dismissedAt: Schema.optional(Schema.NullOr(Schema.DateTimeUtc)),
  dismissedMessageId: Schema.optional(Schema.NullOr(MessageId)),
});
export type OrchestrationV2ThreadNeedsReply = typeof OrchestrationV2ThreadNeedsReply.Type;

export const OrchestrationV2ThreadNeedsReplyJson = OrchestrationV2ThreadNeedsReply.mapFields(
  (fields) => ({
    ...fields,
    flaggedAt: Schema.optional(Schema.NullOr(Schema.DateTimeUtcFromString)),
    dismissedAt: Schema.optional(Schema.NullOr(Schema.DateTimeUtcFromString)),
  }),
);
export type OrchestrationV2ThreadNeedsReplyJson = typeof OrchestrationV2ThreadNeedsReplyJson.Type;
