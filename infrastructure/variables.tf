variable "aws_region" {
  description = "AWS region"
  type        = string
  default     = "ap-south-1"
}

variable "project_name" {
  description = "Project name prefix"
  type        = string
  default     = "agni-guard"
}

variable "environment" {
  description = "Deployment environment"
  type        = string
  default     = "production"
}

variable "ecr_repository_name" {
  description = "ECR repository name"
  type        = string
  default     = "agni-guard-backend"
}

variable "ecs_cluster_name" {
  description = "ECS cluster name"
  type        = string
  default     = "agni-guard-cluster"
}

variable "ecs_service_name" {
  description = "ECS service name"
  type        = string
  default     = "agni-guard-backend-production"
}

variable "ecs_task_cpu" {
  description = "ECS task CPU units"
  type        = number
  default     = 1024
}

variable "ecs_task_memory" {
  description = "ECS task memory in MB"
  type        = number
  default     = 2048
}

variable "s3_bucket_name" {
  description = "S3 bucket name for frontend"
  type        = string
  default     = "agni-guard-dashboard-355258598373"
}

variable "secret_name" {
  description = "Secrets Manager secret name"
  type        = string
  default     = "agni-guard/production"
}

variable "container_port" {
  description = "Container port for REST API"
  type        = number
  default     = 3000
}

variable "websocket_port" {
  description = "Container port for WebSocket"
  type        = number
  default     = 8080
}

variable "auth_enabled" {
  description = "Require a sign-in for the API. Only reaches the running service with the manual step in the README"
  type        = bool
  default     = false
}

variable "signup_enabled" {
  description = "Let people ask for an account. Needs auth_enabled as well. An account without a group can do nothing"
  type        = bool
  default     = false
}

variable "user_admin_enabled" {
  description = "Let an admin create accounts and set roles on the dashboard. Needs hierarchy_enabled as well. Gives the backend access to the users pool"
  type        = bool
  default     = false
}

variable "hierarchy_enabled" {
  description = "Show regions, villages, sites and responses. Needs auth_enabled as well. Only reaches the running service with the manual step in the README"
  type        = bool
  default     = false
}

variable "example_sites_enabled" {
  description = "Let admins and primary contacts show made-up example places. Needs hierarchy_enabled as well"
  type        = bool
  default     = false
}

variable "site_ids" {
  description = "Sites that landowners can be given"
  type        = set(string)
  default     = ["KN"]
}
