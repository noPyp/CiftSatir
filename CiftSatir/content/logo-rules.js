/* Which videos get the ÇiftSatır logo. Series, films and lessons do; clips in a
   social feed, calls and short product videos do not. */
(function (global) {
  'use strict';

  const DS = (global.DualSub = global.DualSub || {});

  // Nothing to study with subtitles here: the extension stays out, as on Shorts.
  const CLIP_SITES = /(^|\.)(instagram\.com|tiktok\.com|threads\.(com|net)|snapchat\.com|pinterest\.[a-z.]+|likee\.video|kwai\.com|9gag\.com|imgur\.com|giphy\.com|tenor\.com)$/;

  // Feeds, chats, calls and live streams. Some of their videos do carry English
  // subtitles; only those get the logo.
  const FEED_SITES = /(^|\.)(x\.com|twitter\.com|facebook\.com|fb\.watch|messenger\.com|reddit\.com|linkedin\.com|tumblr\.com|bsky\.app|vk\.com|discord\.com|web\.whatsapp\.com|web\.telegram\.org|twitch\.tv|kick\.com|meet\.google\.com|zoom\.us|teams\.microsoft\.com|teams\.live\.com)$/;

  const SHORT_SECONDS = 60;

  // The frame's own address: a film embedded in a Facebook page is still a film,
  // and an Instagram post embedded in a news page is still a clip.
  function siteKind(hostname) {
    const host = String(hostname || '').toLowerCase();
    return CLIP_SITES.test(host) ? 'clip' : FEED_SITES.test(host) ? 'feed' : '';
  }

  /* facts: english / subtitles - lines found for this video
            siteOff - the viewer switched this site off in the menu, and needs
                      the logo to switch it on again
            stream  - camera or call, not a file
            width, height, duration - 0 or NaN while unknown */
  function wantsLogo(kind, facts) {
    if (kind === 'clip') {
      return false;
    }
    if (kind === 'feed' && !facts.siteOff) {
      return Boolean(facts.english);
    }
    if (facts.subtitles) {
      return true;
    }
    return !facts.stream && !(facts.height > facts.width) && !(facts.duration < SHORT_SECONDS);
  }

  DS.logoRules = { siteKind: siteKind, wantsLogo: wantsLogo };
})(typeof self !== 'undefined' ? self : this);
