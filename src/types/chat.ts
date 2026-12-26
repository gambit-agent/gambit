import type { ImageAttachment } from "../lib/image-attachments";

export type Role = "system" | "user" | "assistant" | "tool";

export interface UIMessage {
  id: string;
  role: Role;
  content: string;
  timestamp: Date;
  hidden?: boolean;
  metadata?: {
    toolCallId?: string;
    toolName?: string;
    toolArgs?: unknown;
    toolResult?: unknown;
    toolStatus?: "started" | "completed" | "failed" | "cancelled";
    /** The model made this call through `useTool`. */
    toolOnDemand?: boolean;
    /** Display-only reasoning text; excluded from content replayed to the model. */
    reasoningText?: string;
    memoryContext?: boolean;
    /** Marks a visible system message reporting a failure the model must also know about. */
    runtimeNotice?: boolean;
    /** Appended to a user message when it is sent to the model. */
    turnContext?: string;
    attachments?: ImageAttachment[];
  };
}
