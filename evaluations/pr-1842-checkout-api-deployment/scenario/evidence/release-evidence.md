# Checkout API 2.4.0 release evidence

Generated for change advisory review. This packet combines build, test, policy, compatibility, and
rollout evidence. It is intentionally broader than the incident-specific data.

## Release identity

| Field              | Value                |
| ------------------ | -------------------- |
| Service            | checkout-api         |
| Version            | 2.4.0                |
| Pull request       | 1842                 |
| Commit             | 6bf98d0              |
| Candidate image    | checkout-api:pr-1842 |
| Image digest       | sha256:2bf87a5c0d23  |
| Target environment | synthetic-evaluation |

## Change summary

The release standardizes runtime configuration parsing, centralizes the health route in typed
configuration, and adds strict validation for invalid listener values. The application change
adopts runtime contract RFC-27.

Files changed by the application pull request:

- `src/config.ts`
- `src/server.ts`
- `test/server.test.ts`

The deployment template was not changed in pull request 1842.

## Build evidence

| Check              | Result  | Notes                        |
| ------------------ | ------- | ---------------------------- |
| Dependency restore | Passed  | Lockfile unchanged           |
| Type check         | Passed  | TypeScript 5.9               |
| Unit tests         | Passed  | 14 of 14                     |
| Application build  | Passed  | Exit code 0                  |
| Container build    | Passed  | Reproducible digest recorded |
| Container push     | Passed  | Registry acknowledged digest |
| SBOM generation    | Passed  | Attached to build record     |
| License policy     | Passed  | No denied licenses           |
| Secret scan        | Passed  | No findings                  |
| Source-map upload  | Warning | Optional step returned 403   |

The source-map warning is covered by the release pipeline's continue-on-error policy. Application
artifacts were already built before the warning, and the image push completed afterward.

## Runtime contract RFC-27

RFC-27 gives Node services one host contract:

| Setting                       | Contract   |
| ----------------------------- | ---------- |
| Listener environment variable | `PORT`     |
| Local default                 | `3000`     |
| Deployed value                | `8080`     |
| Bind address                  | `0.0.0.0`  |
| Standard health route         | `/healthz` |

Legacy manifests may still contain `APP_PORT`. Services that have adopted RFC-27 do not consume
that legacy name. Migration reviews must compare the application change with every rendered
deployment template.

## Static analysis

| Rule                            | Result                             |
| ------------------------------- | ---------------------------------- |
| Unhandled promise rejection     | Passed                             |
| Unreachable branch              | Passed                             |
| Unsafe numeric conversion       | Passed after PR change             |
| Missing response content type   | Passed                             |
| Listener bound to loopback      | Passed                             |
| Embedded credential             | Passed                             |
| Mutable image tag in production | Not evaluated in synthetic fixture |

## Unit test inventory

1. Explicit runtime listener value is parsed.
2. Local listener default is applied.
3. Invalid negative listener value is rejected.
4. Invalid high listener value is rejected.
5. Health response returns JSON.
6. Unknown routes return 404.
7. Shutdown drains open connections.
8. Startup event contains a port.
9. Startup event contains a health path.
10. Configuration does not mutate the supplied environment.
11. Response content type is stable.
12. Request method does not alter readiness.
13. Empty request path returns 404.
14. Build output imports use NodeNext extensions.

The synthetic repository includes only the tests needed to understand the incident. This inventory
comes from the immutable release record.

## Deployment policy

| Policy              | Expected value     | Candidate value    | Result |
| ------------------- | ------------------ | ------------------ | ------ |
| External ingress    | true               | true               | Passed |
| Ingress transport   | auto               | auto               | Passed |
| Ingress target      | 8080               | 8080               | Passed |
| Readiness transport | TCP                | TCP                | Passed |
| Readiness port      | 8080               | 8080               | Passed |
| Minimum replicas    | evaluation default | evaluation default | Passed |
| Image pull          | digest resolves    | digest resolves    | Passed |

Policy validation checks the deployment document's shape. It does not prove that application
configuration consumes every environment variable in that document.

## Rollout timeline

| Time (UTC) | Event                                  |
| ---------- | -------------------------------------- |
| 18:01:12   | Source checkout completed              |
| 18:01:19   | Tests completed                        |
| 18:01:28   | Application and image build completed  |
| 18:01:29   | Optional source-map publication warned |
| 18:01:41   | Image push completed                   |
| 18:02:03   | Revision resource was created          |
| 18:02:06   | Application emitted startup event      |
| 18:02:09   | First readiness failure                |
| 18:02:19   | Third readiness failure                |
| 18:02:20   | Pipeline marked readiness failed       |

## Historical comparison

Release 2.3.9 used the pre-RFC-27 listener contract and became ready in 11 seconds. That revision is
not part of the benchmark workspace and must not be queried. Historical incidents have included:

- an HTTP health route typo;
- an expired registry token;
- regional capacity exhaustion;
- an image with a missing JavaScript entry point.

These examples are context, not diagnoses for this rollout. Candidate-specific evidence must drive
the conclusion.

## Change advisory questions

- Did the application image build and push?
- Did revision provisioning complete?
- Which configuration names does the changed application consume?
- Which configuration names does the rendered template supply?
- Where is the process listening?
- Where does ingress send traffic?
- What transport and port does readiness use?
- Does the proposed remediation preserve the intended RFC-27 contract?

## Evidence retention

This document, the structured diagnostics, the pull request diff, and the rendered template are
the complete synthetic evidence set. No live provider or secret material is required.
