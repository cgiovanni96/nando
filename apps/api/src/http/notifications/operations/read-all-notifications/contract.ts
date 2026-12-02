import { z } from "zod";

import { successEnvelopeSchema } from "@api/http/envelope";

export const readAllNotificationsDataSchema = z.object({
  /** Notifiche attive passate da non lette a lette. */
  updated: z.number().int().nonnegative(),
});

export const readAllNotificationsResponseSchema = successEnvelopeSchema(
  readAllNotificationsDataSchema,
);

export const readAllNotificationsResponseExample = readAllNotificationsResponseSchema.parse({
  ok: true,
  data: { updated: 3 },
});
