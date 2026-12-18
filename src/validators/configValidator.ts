import { z } from 'zod';

export default z
  .object({
    youtubeApiKey: z.string().min(1, 'YouTube API Key must be provided'),
    downloadVideos: z.boolean(),
    maximumCompatibility: z.boolean().default(false),
    cacheTimeToLive: z.number().nonnegative().default(1200),
    minimumVideoDuration: z.number().positive().default(180),
    autoDownloadCount: z.number().int().nonnegative().default(1),
  })
  .refine((config) => !config.maximumCompatibility || config.downloadVideos, {
    message: 'Maximum compatibility requires video downloads to be enabled',
    path: ['maximumCompatibility'],
  });
