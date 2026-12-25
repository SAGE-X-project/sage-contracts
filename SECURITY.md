# Security Policy

## Reporting a vulnerability

Please do not open a public issue for security problems.

Use GitHub's private vulnerability reporting for this repository:
https://github.com/SAGE-X-project/sage-contracts/security/advisories/new

The form of [sage](https://github.com/SAGE-X-project/sage/security/advisories/new)
takes reports about the contracts too. One report is enough.

Include the contract and the function, the folder (`v1/` or `v4/`) and the
commit, or the network and the address of a deployed contract, a reproduction,
and the impact you see. You will receive an acknowledgement within 5 business
days. We aim to publish a fix and an advisory within 90 days of the report; if a
fix takes longer we will tell you why and agree a disclosure date with you.

Please reproduce the problem on a local chain, not on a deployed contract that
other people use.

## Supported versions

| Folder | Fixes |
|---|---|
| `v1/` (SAGE 0.9.0-draft.1.1) | Yes |
| `v4/` (SAGE 0.11.0, draft) | Yes |
| `v2/`, `v3/` | They have no contracts |

Fixes go to `main`. A deployed contract is not changed in place: a fix that needs
a new deployment gets its own entry in
[`v1/docs/DEPLOYMENTS.md`](v1/docs/DEPLOYMENTS.md) or
[`v4/docs/DEPLOYMENTS.md`](v4/docs/DEPLOYMENTS.md). These files also say which
deployments are superseded and must not be used.

## Scope

- The contracts and programs in `v1/` and `v4/`, the published ABI and the
  deployment scripts
- The CI workflows and release archives of this repository

Dependencies such as OpenZeppelin have their own policy. Please tell us as well
when a problem in one of them affects a contract here.

## Credit

Credit is given to reporters unless they ask otherwise.
