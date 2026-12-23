import { z } from 'zod';

const durationUnitsInSeconds = { H: 60 * 60, M: 60, S: 1 };

const parseDuration = (duration: string) =>
  [...duration.matchAll(/(\d+)([HMS])/g)].reduce(
    (total, [, value, unit]) =>
      total + Number(value) * durationUnitsInSeconds[unit as keyof typeof durationUnitsInSeconds],
    0,
  );

const thumbnailSchema = z.object({ url: z.url() });

export const channelSchema = z.object({
  id: z.string(),
  snippet: z.object({
    title: z.string(),
    description: z.string(),
    thumbnails: z.object({
      default: thumbnailSchema,
      high: thumbnailSchema.optional(),
      maxres: thumbnailSchema.optional(),
    }),
  }),
});

export const playlistSchema = z.object({
  id: z.string(),
  snippet: z.object({
    title: z.string(),
    description: z.string(),
    channelId: z.string(),
  }),
});

export const playlistItemSchema = z.object({
  snippet: z.object({
    publishedAt: z.coerce.date(),
    resourceId: z.object({ videoId: z.string() }),
  }),
});

export const videoSchema = z.object({
  id: z.string(),
  snippet: z.object({
    title: z.string(),
    description: z.string(),
    publishedAt: z.coerce.date(),
    liveBroadcastContent: z.string(),
  }),
  contentDetails: z.object({
    duration: z.string().default('').transform(parseDuration),
  }),
  status: z.object({
    uploadStatus: z.string(),
    privacyStatus: z.string(),
  }),
});
