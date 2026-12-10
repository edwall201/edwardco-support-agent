variable "subscription_id" {
  description = "Azure subscription to deploy into (az account show --query id -o tsv)."
  type        = string
}

variable "location" {
  description = "Azure region."
  type        = string
  default     = "eastus"
}

variable "prefix" {
  description = "Name prefix for every resource."
  type        = string
  default     = "eddie"
}

variable "image_tag" {
  description = "Tag of the image in ACR to run (pushed with az acr build)."
  type        = string
  default     = "v1"
}

variable "max_replicas" {
  description = "Upper bound for autoscaling. Scales to zero when idle."
  type        = number
  default     = 2
}

variable "openai_api_key" {
  description = "OpenAI API key, stored as a Container Apps secret."
  type        = string
  sensitive   = true
}

variable "supabase_url" {
  description = "Supabase project URL. Required with more than one replica so sessions are shared."
  type        = string
}

variable "supabase_service_role_key" {
  description = "Supabase service-role key (server only)."
  type        = string
  sensitive   = true
}
