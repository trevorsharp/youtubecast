import { rename } from 'node:fs/promises';
import { parse } from 'node:path';

import { $ } from 'bun';
import type { ContentManager } from 'podcast-feeds';

import * as streamingService from './streaming-service';
import * as youTubeService from './youtube-service';

const getVideoFormat = (resolution: string) =>
  `bestvideo[vcodec^=avc1]${resolution}+bestaudio[acodec^=mp4a][vcodec=none]/best[vcodec^=avc1][acodec^=mp4a]${resolution}`;

const HLS_OUTPUT_OPTIONS = ['-f', 'hls', '-hls_playlist_type', 'vod', '-hls_flags', 'single_file'];
const MP4_OUTPUT_OPTIONS = ['-movflags', '+faststart'];

export const removeLeftoverTemporaryFiles = () => $`rm -f ./content/*.{temp,video,audio,part}*`.nothrow().quiet();

export const downloadVideo = async (
  contentId: string,
  contentManager: ContentManager,
  { allowLowerQuality }: { allowLowerQuality: boolean },
) => {
  const filePath = contentManager.getContentFilePath(contentId);
  if (!filePath) {
    return;
  }

  const { dir, name, ext } = parse(filePath);
  const temporaryFilePrefix = `${dir}/${name}.temp`;
  const temporaryFilePath = `${temporaryFilePrefix}${ext}`;
  const downloadFilePath = `${temporaryFilePrefix}.download.mp4`;

  const outputOptions =
    ext === '.m3u8' ? [...HLS_OUTPUT_OPTIONS, '-hls_segment_filename', `${dir}/${name}.ts`] : MP4_OUTPUT_OPTIONS;

  console.log(`Starting video download (${contentId})`);

  await $`yt-dlp \
      --quiet \
      ${streamingService.ytDlpOptions} \
      ${streamingService.videoExtractorOption} \
      --format=${getVideoFormat(allowLowerQuality ? '[height<=1080]' : '[height>720][height<=1080]')} \
      --merge-output-format=mp4 \
      --output=${downloadFilePath} \
      ${youTubeService.getVideoLink(contentId)} && \
    ffmpeg \
      -i ${downloadFilePath} \
      -y \
      -hide_banner \
      -loglevel error \
      -map 0:v:0 \
      -map 0:a:0 \
      -c copy \
      ${outputOptions} \
      ${temporaryFilePath}
    `
    .then(() => rename(temporaryFilePath, filePath))
    .then(() => console.log(`Finished video download (${contentId})`))
    .catch((error) => console.error(`Failed to download video (${contentId}) - ${error.info?.stderr ?? error}`))
    .finally(() => $`rm -f ${temporaryFilePrefix}*`.nothrow().quiet());
};
