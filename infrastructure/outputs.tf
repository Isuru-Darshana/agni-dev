output "cloudfront_distribution_id" {
  description = "Value for the CLOUDFRONT_DIST_ID GitHub secret"
  value       = module.cloudfront.distribution_id
}

output "cloudfront_domain" {
  description = "HTTPS address of the dashboard and API"
  value       = module.cloudfront.domain_name
}
