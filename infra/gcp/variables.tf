variable "project_id" {
  description = "GCP project to deploy into."
  type        = string
}

variable "region" {
  description = "Region for Cloud Run and Artifact Registry."
  type        = string
  default     = "us-east1"
}

variable "service_name" {
  description = "Cloud Run service name."
  type        = string
  default     = "eddie"
}

variable "image_tag" {
  description = "Tag of the image in Artifact Registry to run (pushed with gcloud builds submit)."
  type        = string
  default     = "v1"
}

variable "max_instances" {
  description = "Upper bound for autoscaling. Scales to zero when idle."
  type        = number
  default     = 2
}

variable "openai_api_key" {
  description = "OpenAI API key, stored in Secret Manager."
  type        = string
  sensitive   = true
}

variable "supabase_url" {
  description = "Supabase project URL. Required with more than one instance so sessions are shared."
  type        = string
}

variable "supabase_service_role_key" {
  description = "Supabase service-role key (server only), stored in Secret Manager."
  type        = string
  sensitive   = true
}
