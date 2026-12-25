# Contributor and agent guidance

For behavior changes, first locate the controlling contract and record the proposed specification
delta and concrete acceptance examples in the change; then implement and verify against them. Keep
documentation, examples, and operational guidance current in the same PR. For internal-only
changes, explain why observable behavior is unchanged.

Identify affected owners and versions for cross-repository changes; capability and Platform
contracts remain owned upstream. Do not edit generated outputs by hand. Follow the
[behavior specification and checks](./README.md#behavior-specification) and the existing
[build and test guidance](./README.md#build-test-and-check). Report evidence, gaps, and any
unverified behavior without presenting a proposal as an approved decision.
