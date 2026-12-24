import { z } from 'zod';

const SETTINGS_FILE_PATH = './config/settings.json';

const settingsSchema = z
  .object({
    youtubeApiKey: z.string().min(1, 'YouTube API Key must be provided'),
    downloadVideos: z.boolean(),
    maximumCompatibility: z.boolean().default(false),
    cacheTimeToLive: z.number().nonnegative().default(1200),
    minimumVideoDuration: z.number().positive().default(180),
    autoDownloadCount: z.number().int().nonnegative().default(1),
  })
  .refine((settings) => !settings.maximumCompatibility || settings.downloadVideos, {
    message: 'Maximum compatibility requires video downloads to be enabled',
    path: ['maximumCompatibility'],
  });

const settingsFile = Bun.file(SETTINGS_FILE_PATH);

if (!(await settingsFile.exists())) {
  await Bun.write(
    settingsFile,
    JSON.stringify({ youtubeApiKey: process.env.YOUTUBE_API_KEY ?? '', downloadVideos: false }, null, 2),
  );
}

const settings = settingsSchema.safeParse(await settingsFile.json().catch(() => undefined));

if (!settings.success) {
  throw new Error(`Invalid settings in ${SETTINGS_FILE_PATH}\n${z.prettifyError(settings.error)}`);
}

export const config = settings.data;
