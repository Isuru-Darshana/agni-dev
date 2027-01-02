locals {
  s3_origin_id  = "s3-website"
  alb_origin_id = "alb-api"
}

data "aws_cloudfront_cache_policy" "optimized" {
  name = "Managed-CachingOptimized"
}

data "aws_cloudfront_cache_policy" "disabled" {
  name = "Managed-CachingDisabled"
}

# Forwards all viewer headers, cookies and query strings
data "aws_cloudfront_origin_request_policy" "all_viewer" {
  name = "Managed-AllViewer"
}

resource "aws_cloudfront_distribution" "this" {
  comment             = "${var.project_name} dashboard and API"
  enabled             = true
  is_ipv6_enabled     = true
  default_root_object = "index.html"

  # The cheapest price class that includes edge locations in India
  price_class = "PriceClass_200"

  # S3 website endpoints only support HTTP
  origin {
    origin_id   = local.s3_origin_id
    domain_name = var.s3_website_endpoint

    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = "http-only"
      origin_ssl_protocols   = ["TLSv1.2"]
    }
  }

  # The ALB only has an HTTP listener
  origin {
    origin_id   = local.alb_origin_id
    domain_name = var.alb_dns_name

    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = "http-only"
      origin_ssl_protocols   = ["TLSv1.2"]
    }
  }

  default_cache_behavior {
    target_origin_id       = local.s3_origin_id
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    compress               = true
    cache_policy_id        = data.aws_cloudfront_cache_policy.optimized.id
  }

  # Backend routes. Only /api/* takes writes: responses, node positions and structure, each with a sign-in.
  # CloudFront has no shorter list that includes POST.
  dynamic "ordered_cache_behavior" {
    for_each = {
      "/api/*" = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
      "/ready" = ["GET", "HEAD", "OPTIONS"]
    }

    content {
      path_pattern             = ordered_cache_behavior.key
      target_origin_id         = local.alb_origin_id
      viewer_protocol_policy   = "redirect-to-https"
      allowed_methods          = ordered_cache_behavior.value
      cached_methods           = ["GET", "HEAD"]
      cache_policy_id          = data.aws_cloudfront_cache_policy.disabled.id
      origin_request_policy_id = data.aws_cloudfront_origin_request_policy.all_viewer.id
    }
  }

  # CloudFront caches errors for 10 seconds by default, even when caching is disabled
  dynamic "custom_error_response" {
    for_each = [404, 500, 502, 503, 504]

    content {
      error_code            = custom_error_response.value
      error_caching_min_ttl = 0
    }
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    cloudfront_default_certificate = true
  }

  tags = {
    Project     = var.project_name
    Environment = var.environment
    ManagedBy   = "terraform"
  }
}
