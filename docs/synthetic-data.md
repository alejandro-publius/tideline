# A synthetic snapshot that stays separate

The demo stores a single provenance record in `demo_run` with its UTC generation
time, history length and random seed. The API and the background overview
sweep check this marker before fetching data. Even an expired or missing
fetch log cannot turn a simulation into a mix of real observations and
simulated readings.

## Try it in a disposable database

From the backend directory with its environment activated, create a fresh
path in a dedicated terminal. Keep any other server and detector off this
database.

~~~sh
export TIDELINE_DATABASE_URL="sqlite:///$(mktemp -d)/snapshot.db"
export TIDELINE_HISTORY_REFRESH_MINUTES=0
export TIDELINE_CACHE_TTL_MINUTES=0
export TIDELINE_PREDICTIONS_TTL_MINUTES=0
python -m app.seed_demo --days 3
uvicorn app.main:app
~~~

The zero cache lifetimes deliberately exercise the case that used to refetch.
The dashboard identifies the synthetic snapshot. Series responses use
`source: "demo"`. The overview adds `synthetic: true`. MCP tools that report
measurements include the same flag. History and CSV responses carry
`X-Tideline-Source: synthetic`, and downloads use a `synthetic_` filename prefix.
The CSV columns remain unchanged. Keep this provenance alongside the file if
you rename it.

## Boundaries

- The seeder refuses to overwrite existing observations, refresh records,
  anomaly records or a previous snapshot. Use a new path for each run.
  The seeder can create the schema on startup.
- The station metadata, readings, refresh records and marker are committed
  together. Only use a database with no concurrent writers.
- Existing demo databases cannot be identified reliably. Create a new one
  with this seeder. Run the API once to initialize a normal database's
  schema before using other processes.
- Times are real UTC. An old snapshot eventually leaves the displayed time
  window. The fix deliberately keeps those charts empty until a new demo
  is generated. Map tiles can still require a network connection.
- This separates the usual read and refresh paths. It cannot stop a separate
  process, external database client or older version of the software from
  writing to the same database.

[Tests](../backend/tests/test_demo_isolation.py) exercise refusal, rollback,
source labels, missing and expired fetch logs and the normal CSV contract.
