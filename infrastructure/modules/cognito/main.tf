# Two pools, because Cognito makes an authenticator app mandatory for a whole pool, not for one group.
# No users are created here. An administrator creates them in the Cognito console.
locals {
  tags = {
    Project     = var.project_name
    Environment = var.environment
    ManagedBy   = "terraform"
  }

  pools = {
    admin = {
      mfa_configuration   = "ON"
      min_password_length = 14
      refresh_hours       = 8
    }
    users = {
      mfa_configuration   = "OFF"
      min_password_length = 12
      refresh_hours       = 24
    }
  }

  # What the backend reads to work out a role. Landowners also need exactly one site group.
  user_groups = merge(
    {
      primary   = "All data routes, all sites"
      secondary = "Status level only, all sites"
      landowner = "Status level only, own site. Add one site group as well"
      installer = "No sensor data"
    },
    { for site in var.site_ids : "site-${site}" => "Site of a landowner" }
  )
}

data "aws_caller_identity" "current" {}

resource "aws_cognito_user_pool" "this" {
  for_each = local.pools

  name                = "${var.project_name}-${each.key}"
  user_pool_tier      = "LITE"
  deletion_protection = "ACTIVE"

  # People sign in with their email address
  username_attributes      = ["email"]
  auto_verified_attributes = ["email"]

  username_configuration {
    case_sensitive = false
  }

  # No self-signup, unless signup_enabled opens it for the users pool. Never for the admin pool.
  # A new account has no group, and an account without a group may do nothing.
  admin_create_user_config {
    allow_admin_create_user_only = each.key == "users" ? !var.signup_enabled : true
  }

  # What people write when they ask for an account. It is only shown to the admin and gives no access.
  # Permanent: Cognito can't rename or remove these, or change their type or length. email is not marked as
  # required here, because every client may write the required fields of a pool.
  dynamic "schema" {
    for_each = each.key == "users" ? { requested_role = 64, organisation = 256 } : {}

    content {
      name                = schema.key
      attribute_data_type = "String"
      mutable             = true

      string_attribute_constraints {
        min_length = 0
        max_length = schema.value
      }
    }
  }

  # Authenticator app only. SMS is never set up.
  mfa_configuration = each.value.mfa_configuration

  dynamic "software_token_mfa_configuration" {
    for_each = each.value.mfa_configuration == "ON" ? [1] : []

    content {
      enabled = true
    }
  }

  password_policy {
    minimum_length                   = each.value.min_password_length
    require_lowercase                = true
    require_uppercase                = true
    require_numbers                  = true
    require_symbols                  = false
    temporary_password_validity_days = 3
  }

  account_recovery_setting {
    recovery_mechanism {
      name     = "verified_email"
      priority = 1
    }
  }

  tags = local.tags
}

# Public client for the dashboard. A web page can't keep a secret, so it has none and uses PKCE.
resource "aws_cognito_user_pool_client" "dashboard" {
  for_each = local.pools

  name            = "${var.project_name}-dashboard"
  user_pool_id    = aws_cognito_user_pool.this[each.key].id
  generate_secret = false

  allowed_oauth_flows_user_pool_client = true
  allowed_oauth_flows                  = ["code"]
  allowed_oauth_scopes                 = ["openid"]
  supported_identity_providers         = ["COGNITO"]
  callback_urls                        = ["${var.site_url}/"]
  logout_urls                          = ["${var.site_url}/"]

  # All that a request for an account may fill in. Not the email: that is the user name, and Cognito copies it.
  write_attributes = each.key == "users" ? ["name", "phone_number", "custom:requested_role", "custom:organisation"] : null

  explicit_auth_flows           = ["ALLOW_REFRESH_TOKEN_AUTH"]
  prevent_user_existence_errors = "ENABLED"
  enable_token_revocation       = true

  access_token_validity  = 15
  id_token_validity      = 15
  refresh_token_validity = each.value.refresh_hours

  token_validity_units {
    access_token  = "minutes"
    id_token      = "minutes"
    refresh_token = "hours"
  }
}

# Cognito's own sign-in pages. The name must be unique in the region, so it ends with the account ID.
resource "aws_cognito_user_pool_domain" "this" {
  for_each = local.pools

  domain       = "${var.project_name}-${each.key}-${data.aws_caller_identity.current.account_id}"
  user_pool_id = aws_cognito_user_pool.this[each.key].id
}

# The colours of the dashboard. Cognito only accepts its own class names here.
resource "aws_cognito_user_pool_ui_customization" "this" {
  for_each = local.pools

  # The pages must exist first
  user_pool_id = aws_cognito_user_pool_domain.this[each.key].user_pool_id

  css = <<-CSS
    .background-customizable { background-color: #ffffff; }
    .banner-customizable { background-color: #dbede3; }
    .label-customizable { color: #16302b; font-weight: 600; }
    .textDescription-customizable { color: #16302b; }
    .inputField-customizable { height: 44px; color: #16302b; border: 1px solid #8b9a95; }
    .submitButton-customizable { height: 48px; color: #ffffff; background-color: #16302b; }
    .submitButton-customizable:hover { color: #ffffff; background-color: #2c5f51; }
    .errorMessage-customizable { color: #8a1f12; background-color: #f5d6c9; border: 1px solid #c2321f; }
  CSS
}

resource "aws_cognito_user_group" "admin" {
  name         = "admin"
  description  = "Everything, all sites, bench tests included"
  user_pool_id = aws_cognito_user_pool.this["admin"].id
}

resource "aws_cognito_user_group" "users" {
  for_each = local.user_groups

  name         = each.key
  description  = each.value
  user_pool_id = aws_cognito_user_pool.this["users"].id
}
