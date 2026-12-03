# apps/api

NestJS REST API at /api/v1: auth, owner-scoped authorization and orchestration. Modules: Auth/Users, Projects/ContentItems, Conversations, ContentRules/AudienceProfiles, Research/Sources, Verification (incl. the server-side generation gate), Scripts, AI/Integrations, Assets, Videos/Approvals, SocialAccounts, Publishing, Jobs/Notifications (SSE), Dashboard/Health. Long-running work returns 202 + jobId and is queued to workers.

> Placeholder — implemented in the phase noted in docs/features/README.md.
