output "image" {
  description = "Image path to push with gcloud builds submit --tag <image>."
  value       = local.image
}

output "app_url" {
  value = google_cloud_run_v2_service.app.uri
}
