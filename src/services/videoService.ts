import { $ } from 'bun';
import env from '../env';
import getYoutubeLink from '../utils/getYoutubeLink';
import { z } from 'zod';
import logZodError from '../utils/logZodError';
import { rename, rm } from 'node:fs/promises';
import type { ContentManager } from 'podcast-feeds';

type YtDlpArgs = string[];

const maxStreamingUrlWaitMs = 30_000;

const getVideoStreamingUrl = async (videoId: string) => {
  const hlsStreamingUrl = await getStreamingUrlFromYtDlp(
    videoId,
    getYoutubeLink(videoId),
    await getCookies(),
    getStreamingVideoHlsFormat(),
    getVideoExtractorArgs(),
    false,
  );

  if (hlsStreamingUrl) {
    return hlsStreamingUrl;
  }

  return await getStreamingUrlFromYtDlp(
    videoId,
    getYoutubeLink(videoId),
    await getCookies(),
    getStreamingVideoFallbackFormat(),
    getDefaultExtractorArgs(),
  );
};

const getAudioStreamingUrl = async (videoId: string) =>
  await getStreamingUrlFromYtDlp(
    videoId,
    getYoutubeLink(videoId),
    await getCookies(),
    getAudioOnlyFormat(),
    getDefaultExtractorArgs(),
  );

const getStreamingUrlFromYtDlp = async (
  videoId: string,
  youtubeLink: string,
  cookies: YtDlpArgs,
  format: YtDlpArgs,
  extractorArgs: YtDlpArgs,
  logFailures = true,
) => {
  let parseError: z.ZodError | undefined;

  for (let attempt = 1; attempt <= 2; attempt++) {
    const ytdlpResponse =
      await $`yt-dlp -q --print '%(.{url,available_at})j' --js-runtimes=node --remote-components=ejs:github ${format} ${cookies} ${extractorArgs} ${youtubeLink}`
        .json()
        .catch((error) => {
          if (logFailures)
            console.error(
              `Failed to get streaming URL (${videoId}, attempt ${attempt}/2): ${error.info?.stderr ?? error}`,
            );
        });

    const { data: streamingInfo, error } = z
      .object({ url: z.url(), available_at: z.number().optional() })
      .safeParse(ytdlpResponse);

    if (!error) {
      const waitMs = (streamingInfo.available_at ?? 0) * 1000 - Date.now();

      if (waitMs > maxStreamingUrlWaitMs) {
        return undefined;
      }

      if (waitMs > 0) {
        await Bun.sleep(waitMs);
      }

      return streamingInfo.url;
    }

    parseError = error;
  }

  if (parseError && logFailures) {
    logZodError(parseError);
  }

  return undefined;
};

const downloadVideo = async (videoId: string, contentManager: ContentManager) => {
  const outputVideoFilePath = contentManager.getContentFilePath(videoId);

  if (!outputVideoFilePath) return;

  const isHls = outputVideoFilePath.endsWith('.m3u8');

  const videoPartFilePath = `${env.CONTENT_FOLDER_PATH}/${videoId}.video.mp4`;
  const stagedOutputVideoFilePath = outputVideoFilePath.replace(/\.(m3u8|mp4)$/, '.part.$1');
  const stagedHlsSegmentFilePath = `${env.CONTENT_FOLDER_PATH}/${videoId}.part.ts`;
  const hlsSegmentFilePath = `${env.CONTENT_FOLDER_PATH}/${videoId}.ts`;

  const videoFormat = getDownloadVideoFormat();
  const cookies = await getCookies();
  const extractorArgs = getVideoExtractorArgs();
  const youtubeLink = getYoutubeLink(videoId);

  const ffmpegOptions = isHls ? getFfmpegOptions() : getFfmpegMaximumCompatibilityOptions();

  console.log(`Starting video download (${videoId})`);

  try {
    await $`\
      yt-dlp -q --js-runtimes=node --remote-components=ejs:github ${videoFormat} ${cookies} ${extractorArgs} --merge-output-format=mp4 --output=${videoPartFilePath} ${youtubeLink} && \
      ffmpeg -i ${videoPartFilePath} ${ffmpegOptions} ${stagedOutputVideoFilePath}
    `;

    if (isHls) {
      const playlist = await Bun.file(stagedOutputVideoFilePath).text();
      await Bun.write(stagedOutputVideoFilePath, playlist.replaceAll(`${videoId}.part.ts`, `${videoId}.ts`));
      await rename(stagedHlsSegmentFilePath, hlsSegmentFilePath);
    }
    await rename(stagedOutputVideoFilePath, outputVideoFilePath);

    console.log(`Finished downloading video (${videoId})`);
  } catch (error) {
    const shellError = error as { info?: { stderr?: unknown } };
    console.error(`${shellError.info?.stderr ?? error}`);
  } finally {
    const downloadPartFiles = await Array.fromAsync(
      new Bun.Glob(`${videoId}.video.*`).scan({ cwd: env.CONTENT_FOLDER_PATH, absolute: true, onlyFiles: true }),
    );

    await Promise.all(
      [...downloadPartFiles, stagedOutputVideoFilePath, stagedHlsSegmentFilePath].map((filePath) =>
        rm(filePath, { force: true }),
      ),
    );
  }
};

const getDownloadVideoFormat = () => [
  '--format=bestvideo[vcodec^=avc1][height<=1080]+bestaudio[acodec^=mp4a][vcodec=none]/best[vcodec^=avc1][acodec^=mp4a][height<=1080]',
];

const getStreamingVideoHlsFormat = () => ['--format=best[protocol^=m3u8][vcodec^=avc1][acodec^=mp4a][height<=1080]'];

const getStreamingVideoFallbackFormat = () => [
  '--format=best[ext=mp4][vcodec^=avc1][acodec^=mp4a][height<=1080]/best[vcodec^=avc1][acodec^=mp4a][height<=1080]',
];

const getAudioOnlyFormat = () => ['--format=bestaudio[acodec^=mp4a][vcodec=none]'];

const getCookies = async () => {
  const hasCookiesTxt = await Bun.file(env.COOKIES_TXT_FILE_PATH).exists();
  if (!hasCookiesTxt) return [];

  return [`--cookies=${env.COOKIES_TXT_FILE_PATH}`];
};

const getDefaultExtractorArgs = () => [];

const getVideoExtractorArgs = () => ['--extractor-args=youtube:player_client=default,web_safari'];

const getFfmpegOptions = () => ({
  raw: '-y -hide_banner -loglevel error -map 0:v:0 -map 0:a:0 -c:v copy -c:a copy -f hls -hls_playlist_type vod -hls_flags single_file',
});

const getFfmpegMaximumCompatibilityOptions = () => ({
  raw: '-y -hide_banner -loglevel error -map 0:v:0 -map 0:a:0 -c:v copy -c:a copy -movflags +faststart',
});

export default { getVideoStreamingUrl, getAudioStreamingUrl, downloadVideo };
