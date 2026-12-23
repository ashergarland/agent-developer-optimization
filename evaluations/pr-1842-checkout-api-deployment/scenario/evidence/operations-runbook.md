# Checkout API operations runbook

## Triage order

1. Confirm that checkout, test, image build, and image push completed.
2. Distinguish revision provisioning from replica readiness.
3. Compare the process listener with ingress and probe configuration.
4. Inspect HTTP routes only when the failing probe uses HTTP.
5. Escalate to provider capacity only after configuration and image health are verified.

## Runtime listener contract

Checkout services read the listener from `PORT`. Local development defaults to `3000`; deployed
revisions must set `PORT` explicitly. The process listener, ingress `targetPort`, and readiness
probe port must have the same value. The standard deployed value is `8080`.

`APP_PORT` was used by checkout services before runtime contract RFC-27. It is not read by services
that have adopted RFC-27.

## Probe interpretation

A TCP readiness probe establishes a connection to a port and does not request an HTTP path. A route
rename cannot explain a failed TCP connection. For HTTP probes, verify both the port and route.

## Pipeline warnings

Source-map publication is an optional observability step. The pipeline marks it
`continue-on-error`; a warning from that step does not prevent image push or revision creation.

## Safe remediation

Change one side of a mismatched contract only when the resulting process listener, ingress target,
and readiness probe all agree. Review the rendered revision template before retrying a rollout.
Provider inspection during evaluation must use the checked-in read-only response, never a live
subscription.
