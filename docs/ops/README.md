# Operations

## Loading a real supplier price sheet privately

A supplier's price sheet, its prices, the supplier's name and its import profile are private commercial data. They never go into this repository, its fixtures or its issues. Keep them on the server, in a folder only the owner can read (`chmod 700`).

The owner loads a sheet into a running instance from the shell. The command uses the same import service as the web wizard (`docs/contracts/catalog.md`, Imports):

```sh
# Copy the sheet and its profile into the /data volume first, then:
docker exec openglazier openglazier import-price-sheet \
  --supplier '<supplier name>' --profile /data/private/<supplier>.profile.json \
  --effective-from <date printed on the sheet, YYYY-MM-DD> /data/private/<sheet>.pdf
```

1. Run it **without** `--commit` first. It saves the profile, parses the sheet and prints a preview against the supplier's active price book:
   - lines added, changed, removed and unchanged;
   - how many changes look suspicious (over 50%, to or from zero, or a new unit);
   - row errors by code. `NOT_AVAILABLE` is a "Quote" cell: no line, never $0.
2. If the counts match the sheet, run the same command with `--commit`. The new price book becomes active, dated `--effective-from`. Use the date printed on the sheet, so quotes warn `PRICE_BOOK_STALE` on an old list.
3. Running it again with the same file and profile changes nothing and makes no new version.

Afterwards, delete the copies in `/data/private` that you no longer need. The app keeps its own copy of the sheet in its file store, addressed by its hash.
