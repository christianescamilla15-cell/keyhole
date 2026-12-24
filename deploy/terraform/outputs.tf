output "helm_values" {
  description = "What the chart needs to know: terraform output -raw helm_values > values.aws.yaml"
  value = yamlencode({
    masterKeys = { kind = "kms", name = var.name }
    networkPolicy = {
      database = { cidr = "", podSelector = {}, port = 5432 }
    }
  })
}

output "database_endpoint" {
  value = aws_db_instance.this.endpoint
}

output "database_password_secret" {
  description = "Where AWS keeps the password. Your secrets operator turns it into the Secret the chart asks for."
  value       = aws_db_instance.this.master_user_secret[0].secret_arn
}

output "role_arn" {
  value = aws_iam_role.gateway.arn
}
