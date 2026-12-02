# Discord Music Bot

## Project and workflow

- Node.js 24+ with discord.js, lavalink-client, Lavalink v4 and SQLite. `index.js` is the entry point. Setup and commands are in `README.md`.
- Apply `discord-music-engineering` for playback and Discord integration. Use `code-review-expert` for diffs, and `architecture-review` for ownership and boundaries. Use `clean-architecture` when specifically evaluating dependency direction and `repository-layout-refactor` when implementing a structural change.
- Use `diagnose` as the default debugging workflow, `tdd` for requested or warranted test-first changes, and `verification-before-completion` to confirm results. Select specialist skills according to the question. Project instructions and the user's request govern skill workflows and permissions.

## Architecture and playback

- Keep command handlers focused on validation, authorization and acknowledgement. Keep queue policy and state transitions independent of provider and Discord APIs when extracting modules. Preserve public slash commands, permissions and queue semantics during refactors.
- Maintain one session and worker per guild. Serialize guild connection and teardown operations. Keep blocking provider work off the event loop and network calls outside state locks where possible. Associate audio callbacks and player controls with the active session and track.
- Preserve bounded FIFO operations and extraction concurrency. Handle skip and stop during resolution, stale callbacks, failed playback, idle expiry, and voice disconnect. Clean up Lavalink players, pending work and controls across error and cancellation paths.
- Defer slow Discord responses, recheck voice channel membership after lookup, use least-privilege permissions, respect rate limits and retain URL and local file boundaries. Keep tokens and signed stream URLs out of logs. Use bounded timeouts and retry only transient failures.

## Verification

- Run `npm run check` and the available focused tests. For changes to state transitions, exercise queue order, guild isolation, playback failure, skip/stop races and idle cleanup using fake voice clients with controlled callbacks.
- For audio changes, verify against Lavalink with a controlled audio source. Record live Discord and YouTube results only when each integration is exercised. Use the designated test server and environment-injected credentials for live checks.
