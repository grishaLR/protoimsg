# Paid art

Art packs protoimsg bought. Their licenses let us use them in the app but not
redistribute the files, so they aren't in this repo. They live in a private
repo and are copied here at build time:

```bash
pnpm assets:paid   # needs read access to the private art repo
```

The private repo also keeps full source sheets under `sources/`; the fetch
skips them, so only the packed sheets the app uses are ever deployed.

Deploys fetch them automatically (the `PAID_ASSETS_TOKEN` secret). Without
them the app still runs: the town draws no parked or moving cars, and the
arcade and pool fall back to plain shapes where the art would be.

| Folder         | Pack                                             | From          |
| -------------- | ------------------------------------------------ | ------------- |
| `arcade-room/` | Arcade Game room                                 | Maru          |
| `pool/`        | SMS 8-Ball Pool Asset Pack (Premium)             | chasersgaming |
| `cars/`        | Top-down pixel art vehicles (the ones town uses) | Seveneves.ai  |
| `sckr-town/`   | Town (homes, yards, square) and rooms sheets     | Cute SCKR     |

Each folder has the creator's credit beside the art. In-app credits are in
the town's "What works" notice.
