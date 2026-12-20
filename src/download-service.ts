import { rename } from 'node:fs/promises';

import { $ } from 'bun';
import type { ContentManager } from 'podcast-feeds';

import * as youtubeService from './youtube-service';

const VIDEO_FORMAT =
  'bestvideo[vcodec^=avc1][height<=1080]+bestaudio[acodec^=mp4a][vcodec=none]/best[vcodec^=avc1][acodec^=mp4a][height<=1080]';

const HLS_OUTPUT_OPTIONS = ['-f', 'hls', '-hls_playlist_type', 'vod', '-hls_flags', 'single_file'];
const MP4_OUTPUT_OPTIONS = ['-movflags', '+faststart'];

export const downloadVideo = async (videoId: string, contentManager: ContentManager) => {
  const filePath = contentManager.getContentFilePath(videoId);
  if (!filePath) return;

  const temporaryFilePrefix = filePath.replace(/\.[^.]+$/, '.temp');
  const temporaryFilePath = filePath.replace(/(\.[^.]+)$/, '.temp$1');
  const downloadFilePath = `${temporaryFilePrefix}.download.mp4`;

  const outputOptions = filePath.endsWith('.m3u8')
    ? [...HLS_OUTPUT_OPTIONS, '-hls_segment_filename', filePath.replace(/\.m3u8$/, '.ts')]
    : MP4_OUTPUT_OPTIONS;

  console.log(`Starting video download (${videoId})`);

  const removeTemporaryFiles = () => $`rm -f ${temporaryFilePrefix}*`.nothrow().quiet();
  await removeTemporaryFiles();

  await $`yt-dlp \
      --quiet \
      ${youtubeService.ytDlpOptions} \
      ${youtubeService.videoExtractorOption} \
      --format=${VIDEO_FORMAT} \
      --merge-output-format=mp4 \
      --output=${downloadFilePath} \
      ${youtubeService.getVideoLink(videoId)} && \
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
    .then(() => console.log(`Finished video download (${videoId})`))
    .catch((error) => console.error(`Failed to download video (${videoId}) - ${error.info?.stderr ?? error}`))
    .finally(removeTemporaryFiles);
};
