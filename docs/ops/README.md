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

## Importing customers from a CSV file

`openglazier import-customers` reads a CSV with this header (any column order; an unknown column is an error; every row needs `name` and `type`):

| Column            | Value                                                                                                   |
| ----------------- | ------------------------------------------------------------------------------------------------------- |
| `name`            | the customer's name                                                                                     |
| `type`            | `residential`, `commercial` or `builder`                                                                |
| `email`           | optional                                                                                                |
| `phone`           | optional; `+1…`, or a 10-digit North American number such as `(403) 555-0100`, stored as `+14035550100` |
| `billing_address` | optional                                                                                                |
| `province`        | two letters, default `AB`                                                                               |
| `terms_days`      | payment terms in days, default `0`                                                                      |
| `notes`           | optional                                                                                                |
| `site_address`    | optional; becomes the customer's first site                                                             |

```sh
docker exec -i openglazier openglazier import-customers < customers.csv            # dry run: a report, nothing written
docker exec -i openglazier openglazier import-customers --commit < customers.csv   # import
```

1. The dry run prints the counts and every error by row (`row 6: email: Invalid email address`). Fix the file until it shows `0 errors`: `--commit` refuses a file with any error and imports nothing.
2. A row whose email or phone matches an existing customer (or an earlier row) is skipped with its reason; a row with neither is matched by name. Existing customers are never changed, so running the same file again imports nothing new.

`TODO(real-data)`: map the columns of the owner's real export when it arrives.
