# Lunar Music design policy

Decided after reviewing the official YouTube Music web UI (desktop),
Metrolist desktop, Pear Desktop, and limusic.

## Worldview

**A moonlit glass listening room.** Deep ink-night surfaces, the current
artwork's colors blurred into the walls, glass panels floating over that
light, and one accent color extracted from the playing track. Nothing on
screen is pure black or flat: every surface is either artwork-tinted,
glass over artwork-tint, or a hairline-lit dark panel. Motion is slow and
liquid (300–500ms ease-out), never bouncy or skeuomorphic. No vinyl-disc
or other literal-object gimmicks; the romance comes from light, color,
spacing, and typography.

The moon is the concept, not a picture of the moon. Lunar cues are kept
functional and quiet: tonight's actual moon phase (computed, not tied to
playback) shown small in the sidebar, a thin orbital halo ring slowly
circling the artwork (the "aura" in Lunar), artwork-colored glow like
moonlight through haze, and a starfield. Playback progress is never
mapped to moon phases — that gimmick was explicitly rejected. The phase
display updates daily and is decorative context, not a progress meter.

## Layout (following the official web structure, Lunar-skinned)

- Left sidebar (228px): brand, Home / Search / Library / History /
  Settings, then the user's playlists (signed-in). Official YTM web uses
  the same wide sidebar; ours adds the glass/accent treatment.
- Top bar: back/forward history buttons, centered wide search pill,
  Browse / Download / window captions.
- Content: full-bleed (no centered narrow column). One scrolling content
  region; shelves are full-width rows/carousels with a section header
  (title left, Play-all + arrows right where applicable).
- Bottom player bar (always visible outside the expanded player):
  artwork + title/artist left, transport center, like/lyrics/queue/
  volume/mini right, thin seek line on its top edge. Clicking the bar's
  empty area (or the artwork) opens the expanded player; it never opens
  by itself when a track starts.
- Expanded player: large square artwork left, details right, with a
  曲／ビデオ segmented toggle. Video tracks show the actual video stream
  in the artwork frame; other tracks show the artwork. Closes via the
  prominent chevron at the top-left of the details column, Esc, or by
  clicking the bottom bar again. Queue/Lyrics open as a wide glass side
  panel (theater-like) over the right side.

## Thumbnails (YouTube Music rules)

- Songs/albums/playlists: square, rounded corners (8–16px by context).
- Artists: circular.
- Videos: 16:9 landscape (88×48 in rows, wide in the top-result card).
- Expanded player artwork: large square with rounded corners and a soft
  accent glow; the artwork's blurred colors tint the whole app.

## Search results (official structure)

- Filter chips row (all/songs/videos/albums/artists/playlists).
- Top result as a wide card: large artwork left (square / circular /
  16:9 by kind), kind label, title, and artist • duration middle, with
  uniform-height Save / Play / menu actions at the right edge. The card
  tint is sampled from its own artwork, never a blurred thumbnail.
- Songs/videos as single-column lists with hover play overlay; artist
  and album names in the subtitle are separate links.
- Albums/artists/playlists as horizontal carousels with arrow buttons.

## Home (official structure, personalized)

- Time-of-day greeting, then quick picks (YouTube Music account
  history when signed in, home-feed songs otherwise), then content
  shelves in feed order
  (song shelves render as two-column lists like the official web UI,
  album/playlist shelves as carousels).

## Color / type / motion tokens

- Base surfaces: deep ink `#0d0c13`-ish, glass `rgba(255,255,255,.07)`
  with 1px hairline borders and top inner highlight.
- Accent: dominant color sampled from the current artwork (constrained),
  used for progress, active states, glows, and focus rings.
- Type: UI sans stack tuned per OS for Japanese (Hiragino/Yu Gothic/
  Noto); titles bold gothic; small caps section labels.
- Motion: 180–450ms `cubic-bezier(.22,1,.36,1)`; view changes fade/rise,
  artwork crossfades on track change, no looping gimmick animations
  except the subtle playing-state glow pulse.

## References

- YouTube Music web (desktop): sidebar, top search with rich
  suggestions, top-result hero card, shelf headers with Play-all/arrows,
  bottom player bar, video-capable player page.
- Metrolist desktop: bottom bar + expanded player split, queue/lyrics
  side panels, dynamic color.
- Pear Desktop: plugin-grade features adopted selectively (custom queue,
  speed, output device, skip-silence hooks).
- limusic: search-as-you-type preview, Ctrl+K, colors-follow-playing,
  mini/theater modes (adopted as interactions; its Tauri+mpv engine
  remains a later packaging decision).
