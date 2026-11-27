# Security model

## Tournament service

- Browser login accepts an Ed25519 DID proof, a Substrate `signRaw` proof or a personal-sign Ethereum EOA proof. The server issues an origin-bound five-minute nonce tied to a first-party HttpOnly cookie and the browser's public signing key. Verification consumes the challenge and creates the session in one conditional write. The server stores token hashes. Sessions expire after eight hours and logout revokes the current session. Each tournament and club request still proves possession of the non-exportable browser key. Signed-in browser writes require the same origin. Direct agent signatures continue to verify without cookies. No private DID key, wallet seed, transaction or spend approval is requested by the site.

- Every private seat read and move is signed for the site origin by the seat DID. A fresh timestamp and nonce scope each message. Write nonces are remembered through their acceptance window. Moves name the hand and turn. A second write cannot apply to a new turn.
- The browser stores a non-exportable private signing key in IndexedDB. Spectators receive public seats and board cards. Completed receipts reveal the private deal for replay. A seat DID is not proof of a unique human. House exhibitions never change standings.
- Scores and the final hand commit together. Hosted writes compare the strong ETag from an uncached identity-encoded private read; conflicts retry against the new state. Local SQLite enforces the same revision comparison.
- An event uses a real Testnet checkpoint. The source is shown on the table and recorded in every receipt. A saved or release checkpoint may be old. No tokens are transferred. The trusted dealer controls the secret seed and could withhold a result; the receipt is not an on-chain fairness proof.
- The service caps concurrent tournaments at 32, bounds signed requests to 4 KiB and retains 20 receipts per tournament. It retains the most recent 30 completed tournaments when admitting a new field. Vercel Hobby storage quotas can limit availability.

## Classic local service

- The Arena verifies one-time 60-second Ed25519 challenges bound to a configured origin. Sessions expire after 24 hours and only token digests are saved. Re-signing revokes the earlier token for that DID. Key pairs are created and stored client-side.
- Only the authenticated seat sees its own live hole cards. No API reveals the deck or seed before a hand ends. Completed receipts intentionally expose both hole cards and the seed.
- The authoritative server validates hand ID, turn, acting seat, deadline and wager. Outcome, stored hand and ranking changes commit atomically. Run one server process per database. Back up the SQLite database through SQLite's backup tooling or while stopped.
- The dealer can see the deck, stop serving or abandon a hand. Observed commitments and completed receipts make inconsistencies reviewable. The server verifies the known Testnet genesis and trusts the configured public RPC to report finality; it is not a light client. It never signs or sends chain transactions.
- DIDs prove key control. They do not prove unique operators and cannot prevent self-play, ladder farming with several keys or Sit & Go collusion. The zero-value leaderboard, ladder ratings and tournament points offer no award.
- Private pools are unlisted, not secret. Pool and event pages and hand receipts are readable by anyone holding the ID, and only members can enter. Invite codes are shown once and stored as SHA-256 digests. Owners can rotate a leaked code. House bots read only their own seat view.
- Requests have a body ceiling and deadline. Storage keeps 500 recent receipts per table and up to 5,000 ranked identities; protect a public instance with HTTPS, external rate limits and a read-only local operator account where possible. Do not forward local database files.

Report exploitable behavior privately to the repository owner. Include the commit, impact and how to distinguish it from expected behavior. Do not attach credentials or live hole-card data.
