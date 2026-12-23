import { $ } from 'bun';
import { z } from 'zod';

import * as youTubeService from './youtube-service';

const COOKIES_FILE_PATH = './config/cookies.txt';
const MAX_STREAMING_URL_WAIT_TIME = 30 * 1000;

const HLS_VIDEO_FORMAT = 'best[protocol^=m3u8][vcodec^=avc1][acodec^=mp4a][height<=1080]';
const MP4_VIDEO_FORMAT = 'best[ext=mp4][vcodec^=avc1][acodec^=mp4a][height<=1080]';
const AUDIO_FORMAT = 'bestaudio[acodec^=mp4a][vcodec=none]';

export const ytDlpOptions = [
  '--js-runtimes=node',
  '--remote-components=ejs:github',
  ...((await Bun.file(COOKIES_FILE_PATH).exists()) ? [`--cookies=${COOKIES_FILE_PATH}`] : []),
];

export const videoExtractorOption = '--extractor-args=youtube:player_client=default,web_safari';

const streamingInfoSchema = z.object({
  url: z.url(),
  available_at: z.number().optional(),
});

const fetchStreamingInfo = (contentId: string, options: string[]) =>
  $`yt-dlp --quiet --print ${'%(.{url,available_at})j'} ${ytDlpOptions} ${options} ${youTubeService.getVideoLink(contentId)}`
    .json()
    .then((data) => streamingInfoSchema.parse(data));

const getStreamingUrl = async (contentId: string, options: string[]) => {
  const streamingInfo = await fetchStreamingInfo(contentId, options)
    .catch(() => fetchStreamingInfo(contentId, options))
    .catch((error) => {
      console.error(`Failed to get streaming URL (${contentId}) - ${error.info?.stderr ?? error}`);
      return undefined;
    });

  if (!streamingInfo) {
    return undefined;
  }

  const waitTime = (streamingInfo.available_at ?? 0) * 1000 - Date.now();

  if (waitTime > MAX_STREAMING_URL_WAIT_TIME) {
    return undefined;
  }

  if (waitTime > 0) {
    await Bun.sleep(waitTime);
  }

  return streamingInfo.url;
};

export const getVideoStreamingUrl = async (contentId: string) =>
  (await getStreamingUrl(contentId, [`--format=${HLS_VIDEO_FORMAT}/${MP4_VIDEO_FORMAT}`, videoExtractorOption])) ??
  (await getStreamingUrl(contentId, [`--format=${MP4_VIDEO_FORMAT}`, videoExtractorOption]));

export const getAudioStreamingUrl = (contentId: string) => getStreamingUrl(contentId, [`--format=${AUDIO_FORMAT}`]);
