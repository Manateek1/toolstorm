import * as z from "zod/v4";
import { ERROR_PROFILES } from "../../src/domain/errorProfiles";

const profileNames = Object.keys(ERROR_PROFILES) as [keyof typeof ERROR_PROFILES, ...(keyof typeof ERROR_PROFILES)[]];

export const reportSchema = z.strictObject({
  tool: z.string().regex(/^[a-zA-Z0-9_.-]{1,128}$/).describe("The MCP tool name only"),
  profile: z.enum(profileNames).describe("Failure category for this tool call"),
  code: z.string().regex(/^[a-zA-Z0-9_-]{1,32}$/).optional().describe("Short error code, such as 429 or ETIMEDOUT"),
  agent: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9 ._-]{0,63}$/).optional().describe("MCP client name"),
  id: z.uuid().optional().describe("Use the same UUID when retrying the same report"),
});
export const eventSchema = reportSchema.extend({ id: z.uuid() });
export type Failure = z.infer<typeof eventSchema>;
