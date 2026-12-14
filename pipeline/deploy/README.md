# Pipeline deployment

Infrastructure scripts and configs for provisioning and running `pipeline/` on
Google Cloud and Cloudflare R2.

| File | Purpose |
| --- | --- |
| `setup.sh` | One-time GCP IAM setup: creates `howlate-pipeline` service account with read-only access on `gs://howlate-raw` and write access on `gs://howlate-derived`. |
| `daily.sh` | Builds/pushes the container image and configures the `howlate-daily` Cloud Run Job (16 GiB RAM, 08:00 Pacific Cloud Scheduler trigger, Secret Manager bindings). |
| `github.sh` | Sets up Workload Identity Federation (`howlate-deployer`) with a custom 2-permission IAM role (`run.jobs.get`, `run.jobs.update`) so `.github/workflows/deploy-pipeline.yml` deploys from `main` without static keys. |
| `backfill-vm.sh` | Launches a temporary in-region Spot VM (Python 3.14 + hashed `requirements.lock`) to run `backfill` or `--script` with zero GCS egress charges. |
| `r2-cors.json` / `r2-cors.wrangler.json` | Public read-only (`GET`, `HEAD`) CORS policy for the `howlate` R2 bucket (`data.howlate.la`). |

See [../README.md](../README.md) for required environment variables and operational
commands.
