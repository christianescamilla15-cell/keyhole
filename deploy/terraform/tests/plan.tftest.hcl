# Runs without an account: AWS is a stand-in, and what is checked is what would be asked of it.
mock_provider "aws" {
  mock_data "aws_caller_identity" {
    defaults = { account_id = "111122223333" }
  }
  mock_data "aws_partition" {
    defaults = { partition = "aws" }
  }
  mock_data "aws_region" {
    defaults = { region = "eu-west-1" }
  }
  mock_data "aws_iam_policy_document" {
    defaults = { json = "{}" }
  }
}

variables {
  name                   = "clinic"
  cluster_name           = "main"
  vpc_id                 = "vpc-1"
  subnet_ids             = ["subnet-1", "subnet-2"]
  node_security_group_id = "sg-1"
  alert_emails           = ["someone@example.com"]
}

run "the_database_is_private_encrypted_and_hard_to_lose" {
  command = plan
  assert {
    condition     = aws_db_instance.this.storage_encrypted && !aws_db_instance.this.publicly_accessible && aws_db_instance.this.deletion_protection
    error_message = "It has to be encrypted, private and protected."
  }
  assert {
    condition     = aws_db_instance.this.manage_master_user_password && aws_db_instance.this.password == null
    error_message = "The password can't go through Terraform."
  }
  assert {
    condition     = [for p in aws_db_parameter_group.this.parameter : p.value if p.name == "rds.force_ssl"] == ["1"]
    error_message = "It can't accept connections without TLS."
  }
}

run "it_only_uses_keys_with_its_own_name" {
  command = plan
  assert {
    condition = alltrue([
      for s in data.aws_iam_policy_document.keys.statement :
      s.sid == "NameThem" || length([for c in s.condition : c if contains(["aws:RequestTag/keyhole", "aws:ResourceTag/keyhole"], c.variable) && c.values == tolist(["clinic"])]) == 1
    ])
    error_message = "Every permission has to be tied to the name."
  }
  assert {
    condition     = alltrue([for s in data.aws_iam_policy_document.keys.statement : !contains(s.actions, "kms:*") && !contains(s.actions, "kms:CancelKeyDeletion")])
    error_message = "The gateway can destroy keys, but it can't bring them back."
  }
}

run "a_backup_can_t_outlive_a_period" {
  command = plan
  variables {
    period_days = 7
    backup_days = 14
  }
  expect_failures = [var.backup_days]
}

run "one_subnet_is_not_enough" {
  command = plan
  variables {
    subnet_ids = ["subnet-1"]
  }
  expect_failures = [var.subnet_ids]
}
