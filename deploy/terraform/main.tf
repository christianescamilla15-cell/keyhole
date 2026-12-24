data "aws_caller_identity" "this" {}
data "aws_partition" "this" {}
data "aws_region" "this" {}

locals {
  arn     = "arn:${data.aws_partition.this.partition}:kms:${data.aws_region.this.region}:${data.aws_caller_identity.this.account_id}"
  aliases = "${local.arn}:alias/keyhole/${var.name}/*"
  tags    = { keyhole = var.name }
}

# ------------------------------------------------------------------------------------------- the master keys

# The gateway makes its own, one for each period. It can only make keys with its name on them, and only use those.
data "aws_iam_policy_document" "keys" {
  statement {
    sid       = "MakeKeysWithItsNameOnThem"
    actions   = ["kms:CreateKey", "kms:TagResource"]
    resources = ["*"]
    condition {
      test     = "StringEquals"
      variable = "aws:RequestTag/keyhole"
      values   = [var.name]
    }
    condition {
      test     = "ForAllValues:StringEquals"
      variable = "aws:TagKeys"
      values   = ["keyhole"]
    }
  }
  statement {
    sid       = "NameThem"
    actions   = ["kms:CreateAlias"]
    resources = [local.aliases]
  }
  statement {
    sid       = "UseAndDestroyThoseAndNoOther"
    actions   = ["kms:CreateAlias", "kms:DescribeKey", "kms:Encrypt", "kms:Decrypt", "kms:ScheduleKeyDeletion"]
    resources = ["${local.arn}:key/*"]
    condition {
      test     = "StringEquals"
      variable = "aws:ResourceTag/keyhole"
      values   = [var.name]
    }
  }
}

data "aws_iam_policy_document" "pods" {
  statement {
    actions = ["sts:AssumeRole", "sts:TagSession"]
    principals {
      type        = "Service"
      identifiers = ["pods.eks.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [data.aws_caller_identity.this.account_id]
    }
  }
}

resource "aws_iam_role" "gateway" {
  name               = "keyhole-${var.name}"
  assume_role_policy = data.aws_iam_policy_document.pods.json
  tags               = local.tags
}

resource "aws_iam_role_policy" "keys" {
  name   = "master-keys"
  role   = aws_iam_role.gateway.id
  policy = data.aws_iam_policy_document.keys.json
}

resource "aws_eks_pod_identity_association" "gateway" {
  cluster_name    = var.cluster_name
  namespace       = var.namespace
  service_account = var.service_account
  role_arn        = aws_iam_role.gateway.arn
  tags            = local.tags
}

# A destroyed key stops working at once, but AWS keeps it for seven days in case someone regrets it. For those seven days
# an erasure can be undone by whoever has permission, so that is the call somebody has to hear about.
resource "aws_sns_topic" "alerts" {
  name              = "keyhole-${var.name}"
  kms_master_key_id = aws_kms_key.alerts.id
  tags              = local.tags
}

data "aws_iam_policy_document" "alerts_key" {
  statement {
    actions   = ["kms:*"]
    resources = ["*"]
    principals {
      type        = "AWS"
      identifiers = ["arn:${data.aws_partition.this.partition}:iam::${data.aws_caller_identity.this.account_id}:root"]
    }
  }
  statement {
    actions   = ["kms:Decrypt", "kms:GenerateDataKey*"]
    resources = ["*"]
    principals {
      type        = "Service"
      identifiers = ["events.amazonaws.com"]
    }
  }
}

resource "aws_kms_key" "alerts" {
  description             = "Keyhole ${var.name}: alerts"
  enable_key_rotation     = true
  deletion_window_in_days = 7
  policy                  = data.aws_iam_policy_document.alerts_key.json
}

data "aws_iam_policy_document" "alerts" {
  statement {
    actions   = ["sns:Publish"]
    resources = [aws_sns_topic.alerts.arn]
    principals {
      type        = "Service"
      identifiers = ["events.amazonaws.com"]
    }
    condition {
      test     = "ArnEquals"
      variable = "aws:SourceArn"
      values   = [aws_cloudwatch_event_rule.regret.arn]
    }
  }
}

resource "aws_sns_topic_policy" "alerts" {
  arn    = aws_sns_topic.alerts.arn
  policy = data.aws_iam_policy_document.alerts.json
}

resource "aws_sns_topic_subscription" "alerts" {
  for_each  = toset(var.alert_emails)
  topic_arn = aws_sns_topic.alerts.arn
  protocol  = "email"
  endpoint  = each.value
}

resource "aws_cloudwatch_event_rule" "regret" {
  name        = "keyhole-${var.name}-regret"
  description = "Someone is bringing back a destroyed key, or changing who can use one"
  event_pattern = jsonencode({
    source        = ["aws.kms"]
    "detail-type" = ["AWS API Call via CloudTrail"]
    detail = {
      eventSource = ["kms.amazonaws.com"]
      eventName   = ["CancelKeyDeletion", "PutKeyPolicy", "CreateGrant", "ReplicateKey", "DisableKey", "UpdateAlias"]
    }
  })
  tags = local.tags
}

resource "aws_cloudwatch_event_target" "regret" {
  rule = aws_cloudwatch_event_rule.regret.name
  arn  = aws_sns_topic.alerts.arn
}

# ------------------------------------------------------------------------------------------------ the database

resource "aws_db_subnet_group" "this" {
  name       = "keyhole-${var.name}"
  subnet_ids = var.subnet_ids
  tags       = local.tags
}

resource "aws_security_group" "database" {
  name        = "keyhole-${var.name}-database"
  description = "PostgreSQL, from the pods and from nowhere else"
  vpc_id      = var.vpc_id
  tags        = local.tags
}

resource "aws_vpc_security_group_ingress_rule" "database" {
  security_group_id            = aws_security_group.database.id
  description                  = "The pods"
  referenced_security_group_id = var.node_security_group_id
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
}

resource "aws_db_parameter_group" "this" {
  name   = "keyhole-${var.name}"
  family = "postgres17"
  parameter {
    name  = "rds.force_ssl"
    value = "1"
  }
  tags = local.tags
}

resource "aws_db_instance" "this" {
  identifier                      = "keyhole-${var.name}"
  engine                          = "postgres"
  engine_version                  = "17"
  instance_class                  = var.instance_class
  allocated_storage               = var.storage_gb
  storage_type                    = "gp3"
  storage_encrypted               = true
  db_name                         = "keyhole"
  username                        = "keyhole"
  manage_master_user_password     = true # AWS makes it, keeps it and changes it. It never goes through Terraform.
  db_subnet_group_name            = aws_db_subnet_group.this.name
  vpc_security_group_ids          = [aws_security_group.database.id]
  parameter_group_name            = aws_db_parameter_group.this.name
  publicly_accessible             = false
  multi_az                        = true
  backup_retention_period         = var.backup_days
  copy_tags_to_snapshot           = true
  auto_minor_version_upgrade      = true
  performance_insights_enabled    = true
  enabled_cloudwatch_logs_exports = ["postgresql", "upgrade"]
  deletion_protection             = true
  skip_final_snapshot             = false
  final_snapshot_identifier       = "keyhole-${var.name}-last"
  tags                            = local.tags
}
