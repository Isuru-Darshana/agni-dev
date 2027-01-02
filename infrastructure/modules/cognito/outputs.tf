# Settings for the backend. None of these is a secret: the dashboard sends them to every visitor.
output "backend_settings" {
  value = merge([
    for key, prefix in { admin = "ADMIN", users = "USER" } : {
      "${prefix}_POOL_ID"      = aws_cognito_user_pool.this[key].id
      "${prefix}_CLIENT_ID"    = aws_cognito_user_pool_client.dashboard[key].id
      "${prefix}_LOGIN_URL"    = "https://${aws_cognito_user_pool_domain.this[key].domain}.auth.${var.aws_region}.amazoncognito.com"
    }
  ]...)
}

output "users_pool_arn" {
  value = aws_cognito_user_pool.this["users"].arn
}
