const getSearchText = (rawSearch: string) => {
  const search = rawSearch.trim();

  try {
    return getYouTubeLinkTarget(search) || search;
  } catch {
    return search;
  }
};

const getYouTubeLinkTarget = (search: string) => {
  if (!/^(https?:\/\/)?([\w-]+\.)?youtube\.com\//i.test(search)) {
    return undefined;
  }

  const { pathname, searchParams } = new URL(search.replace(/^(https?:\/\/)?/i, 'https://'));
  const playlistId = searchParams.get('list');

  if (playlistId) {
    return playlistId;
  }

  const [path, path2] = pathname
    .split('/')
    .filter((segment) => segment)
    .map((segment) => decodeURIComponent(segment));

  if (path === 'watch') {
    return undefined;
  }

  return (path === 'channel' || path === 'c' || path === 'user') && path2 ? path2 : path;
};

export default getSearchText;
