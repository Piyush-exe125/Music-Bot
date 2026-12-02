# Discord Music Bot

Node.js and discord.js handle commands and guild sessions. Lavalink v4 handles audio. SQLite stores each server's DJ role, volume, autoplay setting and queue snapshot, plus personal playlists.

## Start the bot

1. Install Node.js 24+ and Java 17+. Download the standard `Lavalink.jar` from the [Lavalink 4.2.2 release](https://github.com/lavalink-devs/Lavalink/releases/tag/4.2.2) into the `lavalink/` folder.
   For YouTube, place [youtube-plugin-1.18.2.jar](https://maven.lavalink.dev/releases/dev/lavalink/youtube/youtube-plugin/1.18.2/youtube-plugin-1.18.2.jar) in `lavalink/plugins/`. SoundCloud can run by itself if you skip this plugin.
2. Set a private `LAVALINK_PASSWORD` in your terminal. Start Lavalink from its config directory.

   ```sh
   cd lavalink
   java -jar Lavalink.jar
   ```

3. Create a bot in the [Discord Developer Portal](https://discord.com/developers/applications). Install it in your test server with the `bot` and `applications.commands` scopes and grant **View Channel**, **Send Messages**, **Embed Links**, **Connect**, and **Speak** in the appropriate channels. Slash commands use the standard Guilds and GuildVoiceStates intents.
4. In the project directory, run `npm ci` and copy `.env.example` to `.env`. Set your Discord bot token and the same Lavalink password. Set `DISCORD_GUILD_ID` to register commands in one test server. Run `npm start`. Command registration replaces the application's commands in the selected scope. Use a dedicated Discord application for this bot.
5. Join a regular voice channel and try `/search` or `/play`. If you use a separate Lavalink host, set `LAVALINK_URL` to its private endpoint or authenticated HTTPS endpoint, and keep its access restricted.

The bundled Lavalink config enables SoundCloud and loads the Lavalink YouTube plugin when its JAR is installed. Name searches default to SoundCloud. Set `SEARCH_SOURCE=ytsearch` to search YouTube by default. Spotify, Apple Music and Deezer links require source configuration on your Lavalink instance, such as [LavaSrc](https://github.com/topi314/LavaSrc) with the necessary provider credentials. A metadata provider can match a track to audio from another configured source. Provider availability depends on where Lavalink runs and which plugins are installed. The packaged configuration disables generic HTTP and local paths.

## Commands

| Action | Commands |
| --- | --- |
| Play | `/play`, `/search` with a selection menu, `/playnext` for DJs |
| Control | `/nowplaying` with buttons, `/pause` to toggle pause, `/skip`, `/stop`, `/volume`, `/seek`, `/loop`, `/filter` |
| Queue | `/queue show`, `/queue shuffle`, `/queue move`, `/queue remove`, `/restore` |
| Personal playlists | `/playlist save`, `/playlist list`, `/playlist play`, `/playlist delete` |
| Server settings | `/settings dj`, `/settings autoplay` |

Listeners in the voice channel can request tracks and vote to skip. Vote skip needs a majority of non-bot listeners in the current channel. DJs and members with Manage Server can skip immediately and use playback and queue controls. Manage Server configures the DJ role and autoplay. Autoplay recommends another track by the last track's artist when the queue runs out.

The bot supports one voice session per server and disconnects after three minutes of an empty queue. Imports are capped at 50 tracks per request and the pending queue at 200. For a restart or disconnect, `/restore` loads the last saved current track and pending queue. The current track starts from the beginning. A new queue can replace the saved snapshot, so use `/restore` first. `/stop` clears the saved queue too.

SQLite defaults to `data/music.sqlite`. Mount the entire `data/` directory on persistent storage when hosting in a container. Run `npm test` for local regression checks and `npm run check` for syntax validation.
