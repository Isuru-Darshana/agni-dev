data "aws_vpc" "default" {
  default = true
}

data "aws_subnets" "default" {
  filter {
    name   = "vpc-id"
    values = [data.aws_vpc.default.id]
  }
}

# Addresses that CloudFront uses to reach origins. AWS keeps the list up to date.
data "aws_ec2_managed_prefix_list" "cloudfront" {
  name = "com.amazonaws.global.cloudfront.origin-facing"
}

# Inbound rules per security group. AWS counts the CloudFront list as 55 rules,
# so it fits once in the default quota of 60. A second port with this list would not fit.
data "aws_servicequotas_service_quota" "rules_per_security_group" {
  service_code = "vpc"
  quota_code   = "L-0EA8095F"
}

locals {
  cloudfront_list_rules = 55
}

resource "aws_security_group" "alb" {
  name        = "${var.project_name}-alb-sg"
  description = "AGNIGUARD ALB Security Group"
  vpc_id      = data.aws_vpc.default.id

  # Visitors must come through CloudFront. Port 80 is the only listener.
  ingress {
    from_port       = 80
    to_port         = 80
    protocol        = "tcp"
    prefix_list_ids = [data.aws_ec2_managed_prefix_list.cloudfront.id]
  }

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  # Stops the plan, before the old rules are removed, if the new one would not fit
  lifecycle {
    precondition {
      condition = (
        length(data.aws_ec2_managed_prefix_list.cloudfront.entries) <= local.cloudfront_list_rules &&
        local.cloudfront_list_rules <= data.aws_servicequotas_service_quota.rules_per_security_group.value
      )
      error_message = "The CloudFront address list does not fit in the quota for rules per security group."
    }
  }

  tags = {
    Project     = var.project_name
    Environment = var.environment
    ManagedBy   = "terraform"
  }
}

resource "aws_lb" "this" {
  name               = "${var.project_name}-alb"
  internal           = false
  load_balancer_type = "application"
  security_groups    = [aws_security_group.alb.id]
  subnets            = data.aws_subnets.default.ids

  tags = {
    Project     = var.project_name
    Environment = var.environment
    ManagedBy   = "terraform"
  }
}

resource "aws_lb_target_group" "this" {
  name        = "${var.project_name}-backend-tg"
  port        = var.container_port
  protocol    = "HTTP"
  vpc_id      = data.aws_vpc.default.id
  target_type = "ip"

  health_check {
    path                = "/health"
    healthy_threshold   = 2
    unhealthy_threshold = 3
    interval            = 30
  }

  tags = {
    Project     = var.project_name
    Environment = var.environment
    ManagedBy   = "terraform"
  }
}

resource "aws_lb_listener" "http" {
  load_balancer_arn = aws_lb.this.arn
  port              = 80
  protocol          = "HTTP"

  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.this.arn
  }
}