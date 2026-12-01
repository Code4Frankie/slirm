# Demo data

What `npm run seed` loads, and how to use it.

`npm run seed` wipes the database (refuses in production without `--force`) and loads:
- **Reference data for all 36 states + FCT and all 774 LGAs** (`api/src/data/ng-states-lgas.json`; every state's LGA
  count matches the published figures). Only the demo states are `isActive`; the rest are listed but not onboarded.
- **Demo states:** Benue `BN`, Nasarawa `NS`, Enugu `EN`, Plateau `PL`, Cross River `CR`, Rivers `RV` (111 LGAs).
  Makurdi and Lafia get 150 titles each; every other LGA gets 10-40. Names are fictional, regionally flavoured.
- **Bills, payments and receipts** for last year (about 85% collected) and this year (about 62%), with realistic
  late-payment penalties, so the IGR dashboard has data on first load. Output is deterministic (fixed random seed).
- A state admin and an officer (for the pilot LGA) per demo state, plus one super admin.

State codes for non-demo states default to ISO-style codes and can be changed on the `states` record.
Public pickers: `GET /api/v1/reference/states` and `GET /api/v1/reference/states/:code/lgas`.
`npm run job:bills` bills only active states; the seed already creates bills for the demo states.
