output "dns_name" {
  value = aws_lb.this.dns_name
}

output "target_group_arn" {
  value = aws_lb_target_group.this.arn

  # ECS can only register with the target group once a listener attaches it to the ALB
  depends_on = [aws_lb_listener.http]
}

output "security_group_id" {
  value = aws_security_group.alb.id
}

output "alb_arn" {
  value = aws_lb.this.arn
}