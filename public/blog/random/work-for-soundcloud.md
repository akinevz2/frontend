# Google's response to evidence of Soundcloud abusing monetization

Leaving your tracks public without taking any action keeps them online and playable as-is. Under SoundCloud's monetization terms, monetization status and track visibility are completely separate—your 64 tracks on [@akinevz](https://soundcloud.com/akinevz/) and 36 on [@akinevz2](https://soundcloud.com/akinevz2/) stay public whether monetization is active, turned off, or never enabled.

What stays untouched

• Public links & embeds. All existing URLs (soundcloud.com... and soundcloud.com...), waveforms, comments, and play counts stay intact.
• No subscription lock-in. Even if an Artist/Artist Pro subscription lapses or you stop using SoundCloud for Artists, SoundCloud does not delete or privatize public uploads (unless you exceed the free tier's 3-hour upload limit and need to upload new tracks, in which case older tracks stay public unless you manually hide them).
• Safe local mirror. Keeping a local JSON export (all_72_likes.json or a full /tracks dump) alongside your akinevz.com list ensures you always have your own independent catalog index regardless of what SoundCloud's UI shows.
If you'd like to export a clean, static JSON archive of all 100 tracks across @akinevz and @akinevz2 (with titles, genres, dates, and URLs) so you have a permanent offline copy alongside akinevz.com, let me know and I can share the curl + jq one-liner.
AI responses may include mistakes. Learn more

> me: would it be sane to attempt bulk clone off their CDN of all of my media for local archival?

Yes—for ~100 tracks, bulk local archival is completely reasonable and low-risk, provided you throttle requests, separate public stream downloads from original master files, and check whether your originals are already accessible via your logged-in SoundCloud account.

1. Streaming CDN vs. Original Master Files

• Public CDN (yt-dlp / HLS streams). Downloading from SoundCloud's streaming CDN captures whatever public stream format SoundCloud serves (typically 128 kbps MP3 or 64/256 kbps Opus/AAC depending on track encoding and account tier)—useful as a complete, tagged mirror of what listeners hear, though transcoded if you uploaded lossless WAV/FLAC/AIFF.
• Original uploaded files (logged-in session). If you still log into @akinevz and @akinevz2, SoundCloud exposes the original uploaded file (download_url / original format) on tracks you own via the authenticated web session (oauth_token cookie), letting you recover un-transcoded WAV/AIFF/FLAC masters if you lost local copies.

2. Practical & Safe Archival Rules for ~100 Tracks

• Throttle requests gently. With ~100 tracks total across both profiles, spacing requests by a few seconds (--sleep-requests 2 --sleep-interval 3 --max-sleep-interval 6) finishes in roughly 10–15 minutes without tripping CDN rate limits (429) or IP blocks.
• Keep a download archive ledger. Using --download-archive archived.txt ensures interrupted runs resume cleanly without re-fetching already-saved audio or artwork.
• Save metadata + cover art alongside audio. Writing .info.json, embedded thumbnails, and descriptions gives you a self-contained static archive you can later feed directly into akinevz.com without touching SoundCloud again.

3. Ready-to-Run yt-dlp Command (Public CDN + Metadata)

```bash
yt-dlp \
  --download-archive soundcloud_archive.txt \
  --write-info-json \
  --write-thumbnail \
  --embed-thumbnail \
  --add-metadata \
  --sleep-requests 2 \
  --sleep-interval 3 \
  --max-sleep-interval 6 \
  -o "%(uploader_id)s/%(upload_date>%Y-%m-%d)s - %(title)s [%(id)s].%(ext)s" \
  "https://soundcloud.com" \
  "https://soundcloud.com"
Use code with caution.
```

• What this saves. Creates two folders (akinevz/ and akinevz2/), each containing the audio file with embedded cover art and ID3/vorbis tags, the original cover image, and the full .info.json metadata dump per track.
• If you want original lossless masters instead. Passing --cookies-from-browser firefox (or chrome) lets yt-dlp use your logged-in session to grab original formats (-f "original/bestaudio") wherever SoundCloud still holds your source file.
If you want to tailor the archival command, let me know:
• Whether you want public streams only or original lossless uploads via your logged-in browser cookies
• If you also want to archive the third-party tracks from all_72_likes.json in a separate folder

I can adjust the yt-dlp flags and output template to match.

> google

>- composed by akinevz