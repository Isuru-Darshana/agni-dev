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
