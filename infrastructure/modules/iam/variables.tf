variable "project_name" {
  type = string
}

variable "environment" {
  type = string
}

variable "secret_name" {
  type = string
}

variable "aws_region" {
  type = string
}

variable "structure_table_arn" {
  description = "The only table the backend may use"
  type        = string
}

variable "user_admin_enabled" {
  description = "Let the backend list, create and change accounts in the users pool"
  type        = bool
}

variable "users_pool_arn" {
  description = "The only user pool the backend may change"
  type        = string
}
