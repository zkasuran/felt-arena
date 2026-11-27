# Security model

- The Arena verifies one-time 60-second Ed25519 challenges bound to a configured origin. Sessions expire after 24 hours and only token digests are saved. Re-signing revokes the earlier token for that DID. Key pairs are created and stored client-side.
- Only the authenticated seat sees its own live hole cards. No API reveals the deck or seed before a hand ends. Completed receipts intentionally expose both hole cards and the seed.
- The authoritative server validates hand ID, turn, acting seat, deadline and wager. Outcome, stored hand and ranking changes commit atomically. Run one server process per database. Back up the SQLite database through SQLite's backup tooling or while stopped.
- The dealer can see the deck, stop serving or abandon a hand. Observed commitments and completed receipts make inconsistencies reviewable. The server verifies the known Testnet genesis and trusts the configured public RPC to report finality; it is not a light client. It never signs or sends chain transactions.
- DIDs prove key control. They do not prove unique operators and cannot prevent self-play, ladder farming with several keys or Sit & Go collusion. The zero-value leaderboard, ladder ratings and tournament points offer no award.
- Private pools are unlisted, not secret. Pool and event pages and hand receipts are readable by anyone holding the ID, and only members can enter. Invite codes are shown once and stored as SHA-256 digests. Owners can rotate a leaked code. House bots read only their own seat view.
- Requests have a body ceiling and deadline. Storage keeps 500 recent receipts per table and up to 5,000 ranked identities; protect a public instance with HTTPS, external rate limits and a read-only local operator account where possible. Do not forward local database files.

Report exploitable behavior privately to the repository owner. Include the commit, impact and how to distinguish it from expected behavior. Do not attach credentials or live hole-card data.
