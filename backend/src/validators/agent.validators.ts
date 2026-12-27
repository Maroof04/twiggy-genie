import { z } from "zod";

export const chatHistoryMessageSchema = z
  .object({
    role: z.enum(["user", "assistant"]),
    content: z.string().trim().min(1).max(4000),
  })
  .strict();

export const agentChatRequestSchema = z
  .object({
    message: z.string().trim().min(1, "Message is required").max(2000),
    // Keep conversation history bounded — never accept unlimited context.
    history: z.array(chatHistoryMessageSchema).max(20).default([]),
  })
  .strict();

export type AgentChatRequest = z.infer<typeof agentChatRequestSchema>;
