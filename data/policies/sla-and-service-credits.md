---
title: SLA and Service Credits
tiers: [managed, enterprise]
---
# SLA and Service Credits

## Availability commitment
- **Managed Services:** 99.9% monthly availability for monitored services.
- **Enterprise:** 99.95% monthly availability, or as set in the MSA.
Advisory and Retainer engagements are consulting time and carry no availability SLA or service credits.

## Incident response times
| Severity | Meaning | Managed Services | Enterprise |
|---|---|---|---|
| Severity 1 | Production down or a security incident | 1 hour, 24/7 | 1 hour, 24/7 |
| Severity 2 | Production degraded | 4 hours, 24/7 | 2 hours, 24/7 |
| Severity 3 | Non-urgent issue or request | 1 business day | 1 business day |

## Service credit schedule
When monthly availability falls below the commitment, the client receives a credit on the next invoice:

| Monthly availability | Managed Services credit | Enterprise credit |
|---|---|---|
| Below commitment (99.9% Managed / 99.95% Enterprise) | 10% | 10% |
| Below 99.0% | 25% | 30% |
| Below 95.0% | 50% | 50% |

Credits are capped at 50% of that month's fee.

## Claiming a credit
Credits must be requested within **30 days** of the incident. Support checks the incident against the incident log below and applies the credit with the `apply_service_credit` action. Credits reduce the next invoice and are never paid out as cash.

## Exclusions
Maintenance announced 72 hours in advance, outages caused by the client's own changes or vendors outside Edward.co's management, and force majeure are excluded.

## Recent incidents
- **INC-2291 (Nov 18, 2026):** 3 h 10 min outage of the monitoring and alerting pipeline in US-East; alerts for managed workloads were not delivered. Monthly availability for affected Managed Services and Enterprise clients: 99.56%. Eligible for a 10% credit.
- **INC-2240 (Oct 2, 2026):** 22 minutes of delayed dashboard updates. No SLA breach (delayed reporting is not downtime).
