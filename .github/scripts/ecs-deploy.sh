#!/usr/bin/env bash
# Deploy an image to the ECS service as a new task definition revision, wait for
# the result, and verify it. Exits 0 only if the new revision is running.
#
# Usage: CLUSTER=... SERVICE=... CONTAINER=... ecs-deploy.sh <image>
#
# Step outputs: previous_revision, new_revision, result (deployed, rolled_back,
# timeout or unverified), started_at, failed_at, finished_at, reason
set -euo pipefail

IMAGE="$1"
: "${CLUSTER:?}" "${SERVICE:?}" "${CONTAINER:?}"
TASK_FILE="$(mktemp)"

output() { echo "$1=$2" | tee -a "${GITHUB_OUTPUT:-/dev/null}"; }

finish() {
  output result "$1"
  if [ "$1" = deployed ]; then echo "$2"; exit 0; fi
  echo "::error::$2"
  exit 1
}

service() {
  aws ecs describe-services --cluster "$CLUSTER" --services "$SERVICE" --query "$1" --output text
}

# ── Register a new revision with only the image changed ──
PREVIOUS="$(service 'services[0].taskDefinition')"
output previous_revision "$PREVIOUS"

aws ecs describe-task-definition --task-definition "$PREVIOUS" --query taskDefinition --output json |
  jq --arg name "$CONTAINER" --arg image "$IMAGE" '
    del(.taskDefinitionArn, .revision, .status, .requiresAttributes, .compatibilities,
        .registeredAt, .registeredBy, .deregisteredAt)
    | (.containerDefinitions[] | select(.name == $name) | .image) = $image' > "$TASK_FILE"
jq -e --arg image "$IMAGE" 'any(.containerDefinitions[]; .image == $image)' "$TASK_FILE" > /dev/null

NEW="$(aws ecs register-task-definition --cli-input-json "file://$TASK_FILE" \
  --query taskDefinition.taskDefinitionArn --output text)"
output new_revision "$NEW"

# ── Update the service and wait ──────────────────────────
DEPLOYMENT="$(aws ecs update-service --cluster "$CLUSTER" --service "$SERVICE" --task-definition "$NEW" \
  --query "service.deployments[?status=='PRIMARY'] | [0].id" --output text)"
echo "Started deployment $DEPLOYMENT"

# The waiter gives up after 10 minutes, and a rollback can take longer
STABLE=false
for attempt in 1 2 3; do
  echo "Waiting for the service to become stable (attempt $attempt of 3)"
  if aws ecs wait services-stable --cluster "$CLUSTER" --services "$SERVICE"; then STABLE=true; break; fi
done

# ── Read when it started, failed and finished ────────────
# A service revision ARN ends with the same number as the deployment ID
RECORD="$(aws ecs list-service-deployments --cluster "$CLUSTER" --service "$SERVICE" \
  --query "serviceDeployments[?ends_with(targetServiceRevisionArn, '/${DEPLOYMENT#ecs-svc/}')] | [0].serviceDeploymentArn" \
  --output text)"
if [ "$RECORD" != None ]; then
  # The record can be finalised shortly after the service becomes stable
  for _ in {1..12}; do
    DETAILS="$(aws ecs describe-service-deployments --service-deployment-arns "$RECORD" \
      --query 'serviceDeployments[0]' --output json)"
    if [ "$STABLE" = false ] || jq -e .finishedAt <<< "$DETAILS" > /dev/null; then break; fi
    sleep 10
  done
  output started_at "$(jq -r '.startedAt // ""' <<< "$DETAILS")"
  output failed_at "$(jq -r '.rollback.startedAt // ""' <<< "$DETAILS")"
  output finished_at "$(jq -r '.finishedAt // ""' <<< "$DETAILS")"
  output reason "$(jq -r '.rollback.reason // .statusReason // "" | gsub("\n"; " ")' <<< "$DETAILS")"
  echo "ECS deployment status: $(jq -r .status <<< "$DETAILS")"
fi

# ── Verify what is actually running ──────────────────────
[ "$STABLE" = true ] || finish timeout "The service did not become stable within 30 minutes."

PRIMARY="$(service "services[0].deployments[?status=='PRIMARY'] | [0].taskDefinition")"
if [ "$PRIMARY" = "$PREVIOUS" ]; then
  finish rolled_back "ECS rolled back: $IMAGE failed to start or pass its health checks. The service is back on $PREVIOUS."
fi
[ "$PRIMARY" = "$NEW" ] || finish unverified "The service is on $PRIMARY, not $NEW."

TASKS="$(aws ecs list-tasks --cluster "$CLUSTER" --service-name "$SERVICE" --desired-status RUNNING \
  --query taskArns --output text)"
if [ -z "$TASKS" ] || [ "$TASKS" = None ]; then finish unverified "The service has no running tasks."; fi
# shellcheck disable=SC2086 # one argument per task
aws ecs describe-tasks --cluster "$CLUSTER" --tasks $TASKS --output json |
  jq -e --arg name "$CONTAINER" --arg revision "$NEW" --arg image "$IMAGE" '
    (.tasks | length > 0) and all(.tasks[]; .taskDefinitionArn == $revision
      and any(.containers[]; .name == $name and .image == $image))' > /dev/null ||
  finish unverified "Not every running task uses $IMAGE from $NEW."

finish deployed "Verified: $NEW is live and running $IMAGE."
