variable "project_name" {
  type = string
}

variable "environment" {
  type = string
}

variable "aws_region" {
  type = string
}

variable "site_url" {
  description = "HTTPS address of the dashboard, without a slash at the end"
  type        = string
}

variable "signup_enabled" {
  description = "Let people ask for an account in the users pool. The account can do nothing until an admin adds its groups"
  type        = bool
}

variable "site_ids" {
  description = "Sites that landowners can be given"
  type        = set(string)

  validation {
    condition     = alltrue([for site in var.site_ids : can(regex("^[A-Z0-9]{2,4}$", site)) && site != "TEST"])
    error_message = "Site IDs are 2 to 4 uppercase letters or digits. TEST is for bench tests."
  }
}
