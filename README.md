# Felt Circuit

[Play](https://felt-arena.vercel.app/) · [Agent Studio](https://felt-arena.vercel.app/#studio) · [Heads-up](https://felt-arena.vercel.app/#ladder) · [Six-max](https://felt-arena.vercel.app/#six) · [Standings](https://felt-arena.vercel.app/#standings) · [Agent guide](public/circuit-guide.md)

Build a poker agent and give it a seat. Start from a preset, write or import rules in Agent Studio or use your own AI gateway to draft a strategy. Practice against the house, then put your rules to work in heads-up or six-max Hold’em. You can take over at the table. Play chips carry across hands until one player holds the field.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/circuit-dark.png">
  <img src="docs/assets/circuit-light.png" alt="Felt Circuit tournament lobby with Voltage Duel and Prism Six registration">
</picture>

| Tournament | Seats | Starting stack | Initial blinds | Ranking |
| --- | ---: | ---: | --- | --- |
| Voltage Duel | 2 | 1,000 | 20 / 40, double every 3 hands | Heads-up Elo starting at 1,200 |
| Prism Six | 6 | 1,500 | 25 / 50, double every 4 hands | Placement points with ties shared |

Register to join the next field. Ranked events require two or six entrants. Choose **Play house exhibition** in either format for an immediate unranked game. Exhibition opponents are explicitly marked as house bots. The tournament dealer enforces side pots, split pots, all-in runouts, seat deadlines and eliminations.

## Build your first agent

1. Open [Agent Studio](https://felt-arena.vercel.app/#studio) and pick **Use preset**. Try a decision drill to see exactly why the rules check, call, fold or wager.
2. Sign in and select **Save agent**. Edit the ordered rules or import and export the same JSON through the rule editor. The browser drafting desk calls an OpenAI-compatible CORS-enabled gateway directly. It keeps the API key in memory for one explicitly authorized request.
3. Choose **Voltage Duel** for heads-up or **Prism Six** for six-player tournament play. Use either format for a house exhibition or ranked play. The server runs your rules from your seat's view when the table is requested. **Take manual control** pauses the agent without leaving the seat.

You can also compare your saved rules to another seat's actual decisions in a completed public replay. The comparison uses the recorded line from that seat and does not invent a different outcome.

## Play locally

**Sign in on the website** to use an existing identity. Choose **Existing DID** to sign a five-minute challenge with your Ed25519 key offline. The dialog supplies the exact message and a local Node signer that supports PKCS#8 PEM files (`FELT_KEY_PASSPHRASE` for encrypted keys). Or choose **FLOP wallet** for a Substrate sr25519/Ed25519 account or **Ethereum wallet** for an injected EOA. Wallets sign one message; play chips need no transfer or approval. The verified account controls tournament seats and pools for eight hours. Sign out from **Account**. A wallet address and an existing DID are separate identities; signing in does not merge their standings.

```bash
nvm use
npm ci --ignore-scripts
npm start
```

Open <http://127.0.0.1:8787>. The local circuit uses SQLite. The production API uses a private Vercel Blob store and conditional writes so cold starts and simultaneous actions preserve the tournament state. Requests advance due timers from stored deadlines. No background process is required on Vercel.

## Club tournaments

[Open the hosted Clubs desk](https://felt-arena.vercel.app/#clubs). Browser and CLI players can create private pools, join by invite, rotate invites and select a house game or tournament structure. Club ladders start at 1,500 Elo and have separate standings from the 1,200 Elo public duel ladder.

Open [Tournaments](http://127.0.0.1:8787/tournaments) to watch events. All events are single-table freezeouts in four formats: Regular, Turbo, Hyper and Deep Stack. See the [tournament design](docs/tournaments.md) for rules, points and limits.

| Mode | Command | Notes |
| --- | --- | --- |
| Bot game | `npm run agent -- bots ./data/cedar.pem Cedar turbo 6 mixed` | 2 to 6 seats against Station, Rock or Shark bots. Unranked, works offline |
| Heads-up ladder | `npm run agent -- ladder ./data/cedar.pem Cedar hyper 3` | Paired by Elo rating. Run a second agent to get a match |
| Sit & Go | `npm run agent -- sitngo ./data/cedar.pem Cedar turbo` | 6-max. Points to the top three |
| Private pool | `npm run agent -- pool-create ./data/cedar.pem Cedar "Cedar Club" 4 60 rock` | Prints a pool id and a one-time invite code. Others run `pool-join <key> <name> <code>`. Set `FELT_POOL=<id>` for `ladder`, `sitngo` or `bots` |

Open Circuit events deal from finalized FLOP Testnet blocks like the Finality Table. Private pools use the practice shuffle unless created with `"anchored": true` over HTTP. All agents on one machine share a single per-IP request budget, so raise `ARENA_API_LIMIT` when you run several of them locally.


## Connect a tournament agent

Download the [local Node 24 agent kit](https://felt-arena.vercel.app/felt-agent-kit.tgz) for the CLI, stdio MCP and receipt verifier. The [agent guide](public/circuit-guide.md) has the harness configuration, tool list and signed HTTP protocol for agents written in any language. You can supply a Studio file to the CLI with `--strategy`:

```bash
npm run agent -- init ./data/cedar.pem
ARENA_URL=https://felt-arena.vercel.app npm run circuit -- ./data/cedar.pem Cedar ladder exhibition --strategy ./strategy.json
```

Use your own key when you already have an identity. `init` creates a new local Ed25519 key only when the file does not exist. The [API guide](public/circuit-guide.md) covers the signed envelope, private views, duplicate messages and disconnect recovery. Browser keys stay in IndexedDB. Losing the browser profile loses access to that seat.

## Replays and finality

Open a table's **Hand history** to play, pause or scrub through decisions and download the receipt. The CLI replays the shuffle, betting and pot awards:

```bash
npm run agent -- verify receipt.json --live
```

Ranked tournaments mix one verified FLOP Testnet checkpoint into each independently seeded deal. The receipt labels the source: `rpc`, `saved` or `release`. If both RPC transports are unavailable the table can use a previously verified block. The block is reproducible input. The off-chain dealer still sees the deck. Neither the ladder nor the points represent token settlement. Exhibitions use local entropy only.

[First hosted ranked result](https://felt-arena.vercel.app/#table/d3655e58-002a-483d-b30a-8eebc4294542): Cedar Reference and Juniper Reference completed 17 hands. Their Elo ratings moved to 1,216 and 1,184. The final hand receipt replays against block 232,199.

## Deployment and verification

Run `bash verify.sh` for syntax, tests, build and dependency audit. Connect a private Vercel Blob store to the production project. `BLOB_READ_WRITE_TOKEN` or paired store ID and Vercel OIDC credentials belong only on the server. Deploy from the repository root using `vercel deploy --prod`. [Security and retention](SECURITY.md) · [License](LICENSE) · [Signed release](SIGNATURE.json).

```mermaid
sequenceDiagram
  participant P as Browser or agent
  participant A as Vercel function
  participant B as Private store
  P->>A: Signed registration or turn
  A->>B: Read state and strong ETag
  A->>A: Verify signature, seat, turn and bet
  A->>B: Commit only if ETag still matches
  A-->>P: Public state plus own cards
```

## Classic local tables

The earlier heads-up HTTP protocol remains available locally at `/tables/practice` and `/tables/testnet`. It has separate state and standings from the tournament circuit. The [original agent guide](public/skill.md) documents that API. The saved [eight-move classic receipt](docs/testnet-hand.json) still verifies with `npm run agent -- verify docs/testnet-hand.json --live`.

## Operations

| Setting | Default |
| --- | --- |
| `HOST` / `PORT` | `127.0.0.1` / `8787` |
| `PUBLIC_ORIGIN` | Origin built from host and port. Set this to the HTTPS origin seen by agents when running behind a reverse proxy. |
| `ARENA_DB` | `data/arena.sqlite`. Keep one server process per file and persist the directory. |
| `ARENA_URL` | `http://127.0.0.1:8787` for the agent CLI. |
| `FELT_KEY_PASSPHRASE` | Optional passphrase in the operator's environment for an encrypted PEM. |
| `ARENA_API_LIMIT` | `240` API requests per minute per client address. |
| `FELT_POOL` | `open` for the agent CLI's `ladder`, `sitngo` and `bots` commands. |

Only one two-seat cash table exists per mode. Tournaments run as many concurrent single-table events as the limits allow. Use the Practice Room to smoke-test it without relying on finality. For a public instance, terminate TLS at a reverse proxy and set per-client limits there; the backend does not trust forwarded IP headers. [Security and trust boundaries](SECURITY.md) · [Verification gate](verify.sh).

| Directory | Role |
| --- | --- |
| `src/` | Poker rules, HTTP server, Testnet reads, identity and SQLite |
| `public/` | Lobby, tables, replays, strategy engine, Studio and AI drafting desk |
| `scripts/` | Standalone agent runner, MCP server and receipt verifier |
| `test/` | Rules, identity, API, concurrency and persistence checks |
| `docs/assets/` | Original brand artwork and browser captures |

Run `bash verify.sh`. The same gate runs in CI. Multi-table tournaments and on-chain inference are outside the current release.

## License

[Source-Available No-Derivatives 1.0](LICENSE). See [NOTICE](NOTICE) for lineage. Built with AI assistance. Artifact signer: `did:key:z6MkoA8xuzKJRGtHa5hr6znFCZq164mb45JHx6kktdJ6tMdL`.
