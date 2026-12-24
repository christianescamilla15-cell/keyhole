#!/usr/bin/env bash
# Two copies of the gateway in a real cluster, with the chart as it is: the limit they share, the network that keeps the
# doors apart, and an update in the middle of the questions. Needs docker, kind, kubectl, helm and node.
set -euo pipefail
cd "$(dirname "$0")/../.."
export KUBECONFIG; KUBECONFIG=$(mktemp)
work=$(mktemp -d)
name=keyhole-ci
forwards=()
finish() {
  code=$?
  if ((code)); then kubectl get pods -o wide || true; kubectl logs -l app.kubernetes.io/name=keyhole --tail=30 || true; fi
  for pid in "${forwards[@]}"; do kill "$pid" 2>/dev/null || true; done
  [[ -n ${KEEP:-} ]] || kind delete cluster --name "$name" -q || true
  rm -rf "$work" "$KUBECONFIG"
  exit "$code"
}
trap finish EXIT
say() { printf '\n== %s\n' "$*"; }

say 'image and cluster'
docker build -q -t keyhole:ci .
kind create cluster --name "$name" -q --wait 60s
kind load docker-image keyhole:ci --name "$name" -q
kubectl apply -f deploy/ci/around.yaml >/dev/null
kubectl rollout status deploy/db deploy/kms --timeout=120s >/dev/null

say 'set up from outside, as whoever runs it would: the operators’ keys never enter the cluster'
kubectl port-forward deploy/db 55433:5432 >/dev/null & forwards+=($!)
kubectl port-forward deploy/kms 55434:8080 >/dev/null & forwards+=($!)
for port in 55433 55434; do timeout 20 bash -c "until (: </dev/tcp/127.0.0.1/$port) 2>/dev/null; do sleep 0.2; done"; done
KEYHOLE_DATABASE=postgres://keyhole:only-to-test@127.0.0.1:55433/keyhole KEYHOLE_SECRETS="$work" \
  KEYHOLE_CONTROL_AUTHORITY=keyhole-control.default.svc KEYHOLE_MASTER_KEYS=kms:ci \
  AWS_ENDPOINT_URL_KMS=http://127.0.0.1:55434 AWS_REGION=eu-west-2 AWS_ACCESS_KEY_ID=local AWS_SECRET_ACCESS_KEY=local \
  node src/sample/try.ts
kubectl create secret generic keyhole-secrets --from-file="$work/index.key" --from-file="$work/audit.key" \
  --from-file="$work/gateway/g1.key" --from-file="$work/gateway/g1.pub" >/dev/null
kubectl create secret generic keyhole-database --from-literal=url=postgres://keyhole:only-to-test@db.default.svc:5432/keyhole >/dev/null
kubectl create secret generic desk --from-file="$work/env" --from-file="$work/help-desk.key" >/dev/null

say 'the chart'
helm install keyhole deploy/helm/keyhole -f deploy/ci/values.yaml --wait --timeout 120s >/dev/null
kubectl get pods -l app.kubernetes.io/name=keyhole --no-headers
kubectl apply -f - >/dev/null <<'YAML'
apiVersion: v1
kind: Pod
metadata: { name: desk, labels: { role: app } }
spec: &spec
  containers:
    - name: desk
      image: keyhole:ci
      command: [sleep, infinity]
      env: [{ name: KEYHOLE_URL, value: 'http://keyhole.default.svc' }, { name: KEYHOLE_SECRETS, value: /desk }]
      volumeMounts: [{ name: desk, mountPath: /desk }]
  volumes: [{ name: desk, secret: { secretName: desk } }]
  terminationGracePeriodSeconds: 0
---
apiVersion: v1
kind: Pod
metadata: { name: stranger }
spec:
  containers: [{ name: stranger, image: keyhole:ci, command: [sleep, infinity] }]
  terminationGracePeriodSeconds: 0
YAML
kubectl wait pod/desk pod/stranger --for=condition=Ready --timeout=60s >/dev/null
ask() { kubectl exec desk -- node src/sample/ask.ts "$@" || true; }

say 'the network'
reach() { kubectl exec "$1" -- wget -qO- -T 3 "http://$2" >/dev/null 2>"$work/reach" && echo open || { grep -q '404' "$work/reach" && echo open || echo closed; }; }
[[ $(reach desk keyhole.default.svc) == open ]]
[[ $(reach desk keyhole-control.default.svc/console/) == closed ]] || { echo 'an app got to the operators’ door'; exit 1; }
[[ $(reach stranger keyhole.default.svc) == closed ]] || { echo 'a stranger got to the apps’ door'; exit 1; }
echo 'the app reaches its own door and not the other one; a stranger reaches neither'

say 'an update while someone is asking: the same person each time, which costs nothing'
kubectl exec desk -- sh -c 'for i in $(seq 40); do node src/sample/ask.ts M100467; sleep 0.2; done' >"$work/during" & asking=$!
sleep 1
kubectl rollout restart deploy/keyhole >/dev/null
kubectl rollout status deploy/keyhole --timeout=120s >/dev/null
wait "$asking" || true
echo "$(grep -c '"name"' "$work/during") of 40 answered"
[[ $(grep -c '"name"' "$work/during") == 40 ]] || { grep -v '"name"' "$work/during" | sort | uniq -c; exit 1; }

say 'the limit is one, however many copies there are: 20 people an hour, and one was already seen'
groups=()
for group in 1 2 3 4; do ask $(seq -f 'M1001%02g' $((group * 10)) $((group * 10 + 9))) >"$work/group$group" & groups+=($!); done
wait "${groups[@]}"
cat "$work"/group* | sed 's/^M[0-9]* *//; s/{.*/answered/' | sort | uniq -c
[[ $(cat "$work"/group* | grep -c '"name"') == 19 ]]
copies=$(for pod in $(kubectl get pods -l app.kubernetes.io/name=keyhole -o name); do kubectl logs "$pod" | grep -c '"code":"hour"' || true; done | grep -vc '^0$')
echo "$copies copies said no"
say 'done'
