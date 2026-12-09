import { z } from 'zod';
import { idSchema, languageSchema, PROMPT_MAX, queuePayloadV1, tooLong } from './common.js';

export const ATTACHMENT_MIME_TYPES = ['text/plain', 'text/markdown', 'text/csv'] as const;
export const MAX_ATTACHMENTS = 3;
export const MAX_ATTACHMENT_CHARS = 100_000;

export const createConversationSchema = z.object({
  title: z.string().trim().max(120).optional(),
  contentItemId: idSchema.optional(),
});

/** Text attachments are read in the browser and sent as text; they are untrusted input. */
export const textAttachmentSchema = z.object({
  name: z.string().trim().min(1).max(200),
  mimeType: z.enum(ATTACHMENT_MIME_TYPES),
  text: z.string().max(MAX_ATTACHMENT_CHARS),
});

export const sendMessageSchema = z.object({
  content: z
    .string()
    .trim()
    .min(1, { error: 'Write a message' })
    .max(PROMPT_MAX, tooLong(PROMPT_MAX)),
  language: languageSchema.optional(),
  durationSec: z.number().int().min(10).max(600).optional(),
  attachments: z.array(textAttachmentSchema).max(MAX_ATTACHMENTS).default([]),
});
export type SendMessage = z.output<typeof sendMessageSchema>;

/** Queue job names on the content queue. */
export const CONTENT_JOBS = {
  understand: 'content.understand',
  research: 'content.research',
  script: 'content.script',
} as const;

export const understandJobPayloadSchema = queuePayloadV1(
  z.object({ conversationId: idSchema, messageId: idSchema }),
);
export type UnderstandJobPayload = z.infer<typeof understandJobPayloadSchema>;
