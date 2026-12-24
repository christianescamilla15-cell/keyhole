{{- define "keyhole.selector" -}}
app.kubernetes.io/name: keyhole
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}
{{- define "keyhole.labels" -}}
{{ include "keyhole.selector" . }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end }}
{{- define "keyhole.check" -}}
{{- if not (and .Values.authority .Values.controlAuthority) }}{{ fail "authority and controlAuthority are missing: the names apps and operators will call it by" }}{{ end }}
{{- if not (has .Values.masterKeys.kind (list "kms" "folder")) }}{{ fail "masterKeys.kind: kms or folder" }}{{ end }}
{{- if and (eq .Values.masterKeys.kind "folder") (gt (int .Values.replicas) 1) }}{{ fail "with masterKeys.kind folder there can only be one replica: the others wouldn't see its keys" }}{{ end }}
{{- if not (or .Values.image.digest .Values.image.tag) }}{{ fail "image.digest is missing (or image.tag, to try it)" }}{{ end }}
{{- end }}
