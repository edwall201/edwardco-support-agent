# Infrastructure: Azure Container Apps and Google Cloud Run

The app runs on Vercel by default. This folder deploys the same container image to
two more clouds with Terraform:

| | Azure | GCP |
|---|---|---|
| Runtime | Container Apps (scales to zero) | Cloud Run v2 (scales to zero) |
| Image registry | Azure Container Registry, pulled with a managed identity | Artifact Registry |
| Secrets | Container Apps secrets | Secret Manager, read by a dedicated service account |
| Logs | Log Analytics workspace | Cloud Logging |
| Image build | `az acr build` (no local Docker needed) | `gcloud builds submit` (no local Docker needed) |

Both use `GET /api/health` for startup and liveness probes. The image is built from
the repo's `Dockerfile` using Next.js `output: "standalone"`.

Supabase is required here: with more than one replica, in-process session memory
would not be shared between instances.

## Prerequisites

- Terraform 1.6 or later
- Azure CLI (`az`) for Azure, Google Cloud CLI (`gcloud`) for GCP
- An OpenAI API key and the Supabase URL and service-role key from `.env.local`

Windows: `winget install Hashicorp.Terraform Microsoft.AzureCLI Google.CloudSDK`
macOS: `brew install terraform azure-cli` and `brew install --cask google-cloud-sdk`

## Azure

```sh
cd infra/azure
cp terraform.tfvars.example terraform.tfvars   # fill in; gitignored

az login
az account show --query id -o tsv              # paste into subscription_id
az provider register --namespace Microsoft.App
az provider register --namespace Microsoft.OperationalInsights

terraform init

# 1. Create the registry first so there is somewhere to push the image.
terraform apply -target=azurerm_container_registry.main

# 2. Build the image in Azure and push it (runs from the repo root).
az acr build --registry "$(terraform output -raw acr_name)" --image eddie:v1 ../..

# 3. Create the rest: identity, environment, and the container app.
terraform apply
terraform output app_url
```

## GCP

```sh
cd infra/gcp
cp terraform.tfvars.example terraform.tfvars   # fill in; gitignored

gcloud auth login
gcloud auth application-default login          # credentials Terraform uses
gcloud config set project YOUR_PROJECT_ID      # billing must be enabled

terraform init

# 1. Enable the APIs and create the Artifact Registry repository.
terraform apply -target=google_artifact_registry_repository.app

# 2. Build the image with Cloud Build and push it (runs from the repo root).
gcloud builds submit ../.. --tag "$(terraform output -raw image)"

# 3. Create secrets, the runtime service account, and the Cloud Run service.
terraform apply
terraform output app_url
```

If `gcloud builds submit` fails with a permission error on the repository, grant the
Cloud Build service account `roles/artifactregistry.writer` on the project.

## Releasing a new version

Build with a new tag (for example `eddie:v2`), set `image_tag = "v2"` in
`terraform.tfvars`, and run `terraform apply`. Each cloud rolls out a new revision.

## Cost and teardown

Both services scale to zero when idle. The fixed costs are the ACR Basic registry on
Azure and storage for images and logs. Remove everything with `terraform destroy` in
each folder.

## Notes

- State is local (`terraform.tfstate`, gitignored). For shared use, add an
  `azurerm` or `gcs` backend.
- `NEXT_PUBLIC_DEV_TOOLS` is inlined at build time. Pass
  `--build-arg NEXT_PUBLIC_DEV_TOOLS=false` (Azure) or use a Cloud Build config to
  hide the developer tools button in a client-facing build.
- The app still calls the OpenAI API directly. Switching to Azure OpenAI or Vertex
  AI would need a code change in `src/lib`.
