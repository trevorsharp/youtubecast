export const searchForFeedId = async (searchText: string) => {
  if (/^(UC[\w-]{22}|(UU|PL)[\w-]{16,})$/.test(searchText)) {
    return searchText;
  }

  return await fetch(
    `https://www.youtube.com/results?q=${encodeURIComponent(searchText.trim())}&hl=en&sp=EgIQAg%253D%253D`,
  )
    .then((response) => response.text())
    .then((html) => html.match(/"channelRenderer":\{"channelId":"(UC[\w-]+)"/)?.[1])
    .catch((error) => {
      console.error(error);
      return undefined;
    });
};
