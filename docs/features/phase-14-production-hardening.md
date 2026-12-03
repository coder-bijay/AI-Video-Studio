# Phase 14 — Production hardening and rollout

| Field           | Value                                       |
| --------------- | ------------------------------------------- |
| Branch          | `feature/phase-14-production-hardening`     |
| Priority        | P0                                          |
| Epic            | US-EPIC-12 Operations & Production          |
| Depends on      | [Phase 0](phase-00-monorepo-foundation.md)  |
| PRD reference   | [PRD](../requirements/PRD.md) §15, §16, §18 |
| Main code areas | infrastructure, .github/workflows           |
| Status          | Not started                                 |

**Goal:** Deploy services independently with secure operations.

## Infrastructure

- [ ] `P14-INFRA-01` Create separate CI/CD workflows for web, API and workers.
- [ ] `P14-INFRA-02` Configure managed PostgreSQL, Redis and object storage.
- [ ] `P14-INFRA-03` Configure TLS, private networking, secrets management and key rotation.
- [ ] `P14-INFRA-04` Add backups and test restore.
- [ ] `P14-INFRA-05` Add health checks, rollback and migration sequencing.

## Security/QA

- [ ] `P14-QA-01` Run dependency, container and secret scans.
- [ ] `P14-QA-02` Test authorization, uploads, rate limits and prompt-injection defenses.
- [ ] `P14-QA-03` Test retention/deletion and temp-media cleanup.
- [ ] `P14-QA-04` Run end-to-end prompt→verification→render→approval→publish tests.
- [ ] `P14-QA-05` Document incidents, provider outage behavior and recovery runbooks.

## Acceptance criteria

- [ ] AC-14.1: Services deploy independently.
- [ ] AC-14.2: Production secrets are outside source control.
- [ ] AC-14.3: Backups/restores are tested.
- [ ] AC-14.4: Critical end-to-end and security checks pass.

## Definition of done

See [Definition of done](README.md#definition-of-done-every-feature).
