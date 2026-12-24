variable "name" {
  description = "What this gateway is called. It is also masterKeys.name in the chart, and part of the alias of each master key."
  type        = string
  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{1,38}$", var.name))
    error_message = "Lowercase letters, digits and dashes."
  }
}

variable "cluster_name" {
  description = "The EKS cluster it runs in, with the Pod Identity agent installed."
  type        = string
}

variable "namespace" {
  type    = string
  default = "keyhole"
}

variable "service_account" {
  description = "The name of the Helm release, which is also the name of its service account."
  type        = string
  default     = "keyhole"
}

variable "vpc_id" {
  type = string
}

variable "subnet_ids" {
  description = "Private subnets for the database, in at least two zones."
  type        = list(string)
  validation {
    condition     = length(var.subnet_ids) >= 2
    error_message = "At least two, in different zones."
  }
}

variable "node_security_group_id" {
  description = "Where the pods connect from. Nothing else reaches the database."
  type        = string
}

variable "instance_class" {
  type    = string
  default = "db.t4g.medium"
}

variable "storage_gb" {
  type    = number
  default = 50
}

variable "period_days" {
  description = "How often you close a period. Erasing someone is final when the period closes and no backup is older than it."
  type        = number
  default     = 30
  validation {
    condition     = var.period_days >= 1 && var.period_days <= 366
    error_message = "From 1 to 366."
  }
}

variable "backup_days" {
  description = "How long database backups are kept."
  type        = number
  default     = 14
  validation {
    condition     = var.backup_days >= 1 && var.backup_days <= min(35, var.period_days)
    error_message = "From 1 to 35, and no longer than a period: an older backup would bring back people who were erased."
  }
}

variable "alert_emails" {
  description = "Who hears that somebody tried to bring back a destroyed master key, or to change who can use one."
  type        = list(string)
  default     = []
}
